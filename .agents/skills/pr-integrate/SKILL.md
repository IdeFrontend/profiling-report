---
name: pr-integrate
description: >-
  Final integration of a pull request: rebase the branch onto master, then a
  fresh-context review-fix loop until only nits remain, then regroup into a
  few logical commits, then merge into master with a merge commit. Use when the
  user asks to integrate a PR, do final integration, review-fix and merge,
  merge into master, or to run the review-fix loop.
  Parameter `review_fix: full | short | off` — configures review-fix loop
  strength. See the Review-fix strength section.
---

# Final PR integration

Land one pull request on `master` in this order. The prompt for the review subagent and the severity table are in [reference.md](reference.md).

A request that only names the review-fix loop runs the rebase and the review-fix loop, then stops. Regroup and merge run when the user asks to integrate, land, or merge the pull request.

## Review-fix strength

Parameter `review_fix: full | short | off` controls step 2 intensity. Default is **full**. Use `short` or `off` only when the caller names that strength.

| Strength | Loop behavior | When to use |
| --- | --- | --- |
| **full** | Up to 4 fresh-subagent passes until only nits remain. | Default, including when the caller does not name a strength. |
| **short** | At most **1** pass. Scope limited to rebase resolutions and regressions vs intent. If that pass adds no commit and leftovers are only nits (or empty), continue to regroup/merge. Prompt variant: [reference.md § Short-pass prompt](reference.md#short-pass-prompt). | Caller names `review_fix: short`. |
| **off** | Skip step 2 entirely. Proceed directly to regroup (step 3), then merge (step 4). | Caller names `review_fix: off`, and step 1 did not hand-resolve any conflict. |

### Conflict override

If step 1 hand-resolved any conflict, the effective strength is **at least `short`** — never stay on `off`. A caller that requested `off` is upgraded to `short`.

If step 4 later hand-resolves a conflict, return to step 2 at **at least `short`**.

## Do not

- Merge into any branch other than `master`. The landing branch is `master`.
- Force-push `master`.
- Merge before the original pull request branch is at the commit being merged. GitHub then shows the pull request **Closed** instead of **Merged**.
- Resume the review subagent. Each pass is a new general-purpose subagent with a self-contained prompt.
- Hand the subagent the parent chat, discarded approaches, or a verdict that the diff is already fine.
- Deploy from the agent. A merge to `master` is what publishes this repository through its normal GitHub and hosting hooks.
- Commit lockfile edits the review did not need. A lockfile that is already part of the reviewed tree stays, so the regrouped tip matches that tree.
- Squash the pull request into one commit during the merge. Step 3 is what makes the history short. Merge with a merge commit.
- Close the pull request with a status call that records “closed without merging”.
- Start the review-fix loop before step 1 has made `origin/master` an ancestor of `HEAD`. A return from step 4 is the later path back into the loop.
- Abort a rebase, or stop the skill, because a commit replay stopped on conflicts. Resolve the conflicts and continue the rebase.
- Merge while GitHub checks on the pull request are pending or red, or while tests for the touched matrix IDs are missing or red.

## Scope

The pull request the user names. With no number, use the current branch’s open pull request whose base is `master`. Refuse a branch named `master`.

## Order

```
- [ ] 0. Identify the pull request, fetch origin/master, require a clean tree
- [ ] 1. Rebase the feature branch onto origin/master, resolve every conflict, and publish that tip before any review
- [ ] 2. Review-fix loop in a fresh subagent until a pass leaves only nits (a review-only request stops the skill here; the immediate no-commit pass after a step 4 return that restored the pre-rebase tip stops the skill)
- [ ] 3. Regroup into 3–7 logical commits with the same tip tree, then force-push that tip to the original branch (skip if the user asked only for the loop)
- [ ] 4. Merge into master with a merge commit after checks are green (skip if the user asked only for the loop)
```

## Step 0: Identify

Check out the pull request branch, then record the branch, the pull request URL, `origin/master`, and `git rev-parse HEAD`. `git status` must be clean. Fetch `origin/master` and the feature branch.

The intent brief waits until the end of step 1, so it describes the commit subjects on the rebased branch.

## Step 1: Rebase onto the base

Run this step before the review-fix loop, including when the user asked only for the loop. The loop reviews `origin/master...HEAD`. Commits that landed on `master` after the fork sit outside that diff until the feature branch contains them. A review of the old fork misses breakage against current `master`.

Stay on the pull request branch. Do not check out `master`. Fetch again. `git status` must be clean.

```bash
git checkout <branch>
git fetch origin master <branch>
git merge --ff-only "origin/<branch>"
test "$(git rev-parse HEAD)" = "$(git rev-parse origin/<branch>)"
```

If checkout fails, stop. Do not fast-forward or push `master`. If the fast-forward fails, or `HEAD` still differs from `origin/<branch>`, stop. Local commits and a diverged pull request branch are both outside this step. Do not rebase either one.

Run `git merge-base --is-ancestor origin/master HEAD`. Exit 0 means `origin/master` is already an ancestor of `HEAD`. Skip the rebase and the force-push. Exit 1 means rebase. Any other exit means stop.

On exit 1, record the tips, then rebase:

```bash
PRE_REBASE=$(git rev-parse HEAD)
REMOTE_TIP=$(git rev-parse "origin/<branch>")
git rebase origin/master
```

A non-zero exit that stops on conflicts is the start of resolution, not a failed rebase. Resolve every conflict and finish the rebase. Do not `git rebase --abort`. Do not `git reset --hard` while the rebase is in progress. Do not pass `-X ours` or `-X theirs`. Do not take a whole file with `git checkout --ours` or `git checkout --theirs`.

During this rebase, index stage 2 is the side already on `HEAD`, which is `origin/master` plus commits replayed earlier. Index stage 3 is the feature commit being replayed. Those sides are the reverse of a merge.

For each unmerged path:

- Read the `master` side and the feature side, including the surrounding change on `origin/master` and in the feature commit.
- The resolved file keeps the `master` change and the feature change. When both sides edit the same behavior, keep the behavior this pull request exists to change, and re-apply it on top of the `master` behavior this pull request does not replace.
- A file `master` deleted stays deleted, unless the feature commit keeps it in order to deliver the pull request's behavior. A file the feature commit deleted stays deleted. A `master` change in that file that is still user-visible moves to the place the feature commit uses now.
- A binary file keeps the `master` change and the feature change. Do not replace it with one side's bytes when that drops the other side. When one version already contains the other side's change, that version is the resolved file. When both sides replace the file, keep the `master` bytes and re-apply the feature change on top of the `master` behavior this pull request does not replace.
- A `package-lock.json` conflict is resolved from the resolved `package.json` with `npm install`. Do not pick one side's lockfile when both sides changed dependencies, and do not add a dependency the two sides did not already add.
- Leave no conflict-marker lines. `git add` the path only after those lines are gone.

When every unmerged path is staged, check the index against `HEAD` before continuing:

```bash
git diff --cached --quiet
```

Exit 0 means the replay is empty. `git rebase --continue` then drops that commit and does not say it is empty. `git status` may say nothing to commit. Do not continue while the index matches `HEAD`.

When that replay is empty because the resolution dropped the feature change, put that change back on top of the `master` side and stage it. Do not skip a commit that still differs from `HEAD`. The same rule applies when Git stops and says the commit is empty.

Skip only when that feature change is already in `HEAD`:

```bash
git rebase --skip
```

When the index differs from `HEAD`, continue and keep the replayed commit message:

```bash
GIT_EDITOR=true git rebase --continue
```

Do not leave the rebase unfinished. Another conflict is the same work again, not a failure. Repeat until `git status` shows no rebase in progress and no unmerged paths.

Record each resolved path for the subagent prompt: what `master` changed, what the feature changed, and what the resolution kept. The review-fix loop treats a resolution that dropped either of those as a must-fix.

When the rebase has finished, require the feature commits on top of `origin/master`:

```bash
git merge-base --is-ancestor origin/master HEAD \
  && test "$(git rev-list --count origin/master..HEAD)" -gt 0
```

If that fails, `git reset --hard "$PRE_REBASE"` and stop. A count of 0 means the rebase dropped the feature commits. Do not start the review-fix loop. Do not push.

A finished rebase writes new SHAs. The patch may differ from the pre-rebase patch, including where a conflict was resolved. The review-fix loop reviews this patch. Do not require a range-diff of `=` here. Step 4 merges when `origin/master` is already an ancestor of the reviewed tip, or when a later clean rebase kept the reviewed patch unchanged. A later rebase that needed a hand resolution is published and reviewed again before that merge.

Publish the rebased tip to the original pull request branch before the loop. The review subagent pushes with a fast-forward, so the remote branch has to already be this tip. Lease against the pre-rebase remote tip. This push is required for a review-only request too. It does not push `master`.

```bash
git push --force-with-lease="refs/heads/<branch>:$REMOTE_TIP" origin HEAD:<branch>
git fetch origin <branch>
test "$(git rev-parse HEAD)" = "$(git rev-parse origin/<branch>)"
```

If the push is rejected or the SHAs differ, `git reset --hard "$PRE_REBASE"` and stop. Do not start the review-fix loop.

When this step did not rebase, skip the force-push. Still require `HEAD` to equal `origin/<branch>` and `origin/master` to be an ancestor of `HEAD` before step 2. If either check fails, stop.

`git status` must be clean.

Write the intent brief from the pull request body and the commit subjects now on `HEAD`: what the user should be able to do when this is on `master`, and which behaviors are deliberate. Keep it under fifteen lines. Rebase resolutions stay in their own prompt field.

## Step 2: Review-fix loop

Start this step after step 1, with `origin/master` an ancestor of `HEAD`. A return from step 4 is the exception. When that return published a hand-resolved rebase, this pass reviews that tip. When that return restored the pre-rebase tip, item 4 below stops the skill if the pass adds no commit.

Determine the effective strength from the Review-fix strength section. Record whether step 1 hand-resolved any conflict — if so, the effective strength is at least `short` (never `off`).

### Strength: off

When the effective strength is `off`, skip this step entirely. Proceed directly to step 3. The caller named `off`, and step 1 did not hand-resolve any conflict.

### Strength: short

When the effective strength is `short`, run **at most 1 pass** with the short-pass prompt from [reference.md § Short-pass prompt](reference.md#short-pass-prompt). The short-pass scope is limited to rebase resolutions and regressions vs intent.

1. Start a **new** general-purpose subagent (`run_in_background: false`). Do not set `resume`. Paste the short-pass prompt from [reference.md](reference.md), filled in. Include the intent brief, the base, the branch, and any rebase resolutions from step 1.
2. Wait for it. Read the commits it added (`git show`) and its list of leftover items.
3. Classify leftovers with the table in [reference.md](reference.md). The parent's classification wins when it disagrees with the subagent's tag.
4. If the pass **adds no commit** and leftovers are only nits (or empty), stop the loop. Stop the skill if the user asked only for the review-fix loop. Continue to step 3 if the user asked to integrate, land, or merge.
5. If the pass fixed something or a must-fix remains, **do not start another pass**. If must-fix remains, stop the skill and report it. Do not regroup or merge.

### Strength: full (default)

Repeat up to four times.

1. Start a **new** general-purpose subagent (`run_in_background: false`). Do not set `resume`. Do not use the bugbot or security-review subagents for this loop. Paste the prompt from [reference.md](reference.md), filled in. Include the intent brief, the base, the branch, any rebase resolutions from step 1 or step 4, and — from pass 2 on — the SHAs and one-line fixes from earlier passes, as facts to re-check.
2. Wait for it. Read the commits it added (`git show`) and its list of leftover items.
3. Classify leftovers with the table in [reference.md](reference.md). The parent’s classification wins when it disagrees with the subagent’s tag.
4. If a pass **adds no commit** and it is the pass that immediately follows a step 4 return which restored the pre-rebase tip, stop the skill. Report why step 4 returned and the leftovers. Do not start another pass, regroup, or merge. A step 4 return that published a hand-resolved rebase does not use this stop. A pass that then adds no commit and leaves only nits continues to step 3.
5. Otherwise, when a pass **adds no commit** and every leftover is a nit, stop the loop. Stop the skill if the user asked only for the review-fix loop. Continue to step 3 if the user asked to integrate, land, or merge.
6. When a pass fixes something, or a must-fix was missed or mistagged, start the next pass from scratch. Name the missed bug in the prompt. Do not do this when item 4 stopped the skill. The parent does not edit the product code during the loop unless the same must-fix survives two passes; then the parent fixes that one item, commits, pushes, and runs one more fresh pass.

After four passes, any remaining must-fix stops the skill. Report it. Do not regroup or merge.

### Step 4 return

A return from step 4 starts this loop again at **at least `short`** strength — never `off`. If step 4 hand-resolved a conflict, return at `short` even if the original strength was `off`. A pass that then commits a fix stays in the loop. A later pass that adds no commit and leaves only nits continues to step 3 when the user asked to integrate, land, or merge, including after a published hand-resolved rebase. The restored-tip return is the case item 4 stops.

## Step 3: Regroup commits

Regroup rewrites history and must not change the reviewed tree. Record that tree before any reset:

```bash
REVIEWED=$(git rev-parse HEAD)
TREE=$(git rev-parse 'HEAD^{tree}')
REMOTE_TIP=$(git rev-parse "origin/<branch>")
git fetch origin master
PARENT=$(git merge-base HEAD origin/master)
```

If `git merge-base` fails, stop. Do not guess a parent.

`PARENT` is the `master` commit the reviewed tip already contains. It is `origin/master` when that ref is an ancestor of `HEAD`, and the fork point when `master` has moved. Soft-reset onto `PARENT`, not onto a newer `origin/master`. A soft reset onto a `master` commit that `HEAD` does not contain keeps the old tree and drops the newer `master` changes. Merging that result publishes the drop. Do not rebase in this step. Step 1 already put this branch on `origin/master` before review. A rebase here changes the reviewed tree. If `origin/master` moved during the loop, step 4 rebases after this tree is preserved. A clean replay merges only when that replay kept the feature patch unchanged. A conflict that the step 4 rebase hand-resolves is published on the feature branch and returns to step 2 before any merge. That merge is a later step 4, after the review leaves only nits. A step 1 resolution does not return this step to review and does not block that merge.

Read `git diff --name-status origin/master...HEAD` and split the paths into logical groups:

- One group is one user-visible behavior or one subsystem, with the tests and docs that belong to it.
- Aim for **3–7** groups. A pull request that is a single concern stays in fewer commits. Past 7, fold the smallest related groups together. Do not split files to hit a count.
- Order groups so earlier commits are the ones later groups build on.

Stay on the feature branch. Never run these resets on `master`.

```bash
git reset --soft "$PARENT"
git reset --mixed
```

The mixed reset unstages the reviewed tree and leaves those files in the working tree. `git add` each group and commit it. The last commit is whatever remains. If the working tree is already clean, do not create an empty commit.

After the last commit, the tip tree must be the reviewed tree:

```bash
test "$(git rev-parse 'HEAD^{tree}')" = "$TREE"
```

If the test fails, `git reset --hard "$REVIEWED"` and stop. Do not push.

Commit subjects follow recent `master` history (`fix(ui): …`, `feat: …`) and stay English. Do not put Han characters in a commit subject. Add a body line only when the subject does not say why. Do not add a `Co-authored-by` trailer; the commit hook adds it.

Force-push that tip to the original pull request branch before any merge. GitHub marks the pull request **Merged** only when this branch’s head commit is the commit that lands on `master`. Merging while the pull request head is still the old history can leave the pull request **Closed** instead of **Merged**.

Force-with-lease is the force-push. It is allowed only on the original feature branch, against the tip recorded above:

```bash
git push --force-with-lease="refs/heads/<branch>:$REMOTE_TIP" origin HEAD:<branch>
git fetch origin <branch>
test "$(git rev-parse HEAD)" = "$(git rev-parse origin/<branch>)"
```

If the push is rejected or the SHAs differ, `git reset --hard "$REVIEWED"` and stop. Do not run step 4, and do not push the feature branch without the lease. A rejected lease means the remote feature branch is not the tip this regroup started from.

Update the pull request body so the summary matches the new commits, and only after that push succeeds. Leave the draft state as it was. Do not merge until `origin/<branch>` is this tip.

## Step 4: Merge into master

Fetch `origin/master` again. Stay on the feature branch.

Run `git merge-base --is-ancestor origin/master HEAD`. Exit 0 means `origin/master` is already an ancestor of `HEAD`; skip the rebase. Exit 1 means it is not. Any other exit means stop.

On exit 1, rebase onto `origin/master` before the merge. Record the regrouped tip first:

```bash
TIP=$(git rev-parse HEAD)
BASE=$(git merge-base HEAD origin/master)
```

If `git merge-base` fails, stop. Do not rebase.

```bash
git rebase origin/master
```

A non-zero exit that stops on conflicts is the start of resolution, not a failed rebase. Resolve every conflict with the rules in step 1. Before `git rebase --continue`, run the step 1 empty-replay check. Do not continue while the index matches `HEAD` and the feature change is missing. Skip an empty replay only when that feature change is already in `HEAD`. When the resolution dropped the feature change, put that change back and continue, as step 1 describes. `git rebase --continue` drops an empty replay without saying the commit is empty. Repeat until `git status` shows no rebase in progress and no unmerged paths. Do not `git rebase --abort` because of a conflict. Do not `git reset --hard` while the rebase is in progress. Remember only the paths this rebase hand-resolved. A step 1 resolution is not in that set.

When the rebase has finished, compare the feature patch:

```bash
git --no-pager range-diff "$BASE".."$TIP" origin/master..HEAD
```

Paths this rebase hand-resolved mean the patch differs because the resolution kept both sides. Do not require `=` for that rebase. Do not `git reset --hard "$TIP"`. Do not merge from this tip. Publish it with the force-push below, and return to step 2 only after that push. After that review leaves only nits, a later step 4 can merge. Name the resolutions in that prompt. A step 1 resolution is not one of those paths and does not take this return.

When this rebase hand-resolved no path, continue only when that command exits 0 and every commit line has `=` between the two short SHAs. An unchanged patch still prints one such line per commit; do not look for empty output.

Any other result when this rebase hand-resolved no path means the patch changed: a `<`, `>`, or `!` between the short SHAs, or a non-zero exit. An empty range makes `git range-diff` fail because the rebase dropped the feature commits. If a rebase is still in progress, finish it with the rules above. Do not abort it. If that finish hand-resolved a path, take the hand-resolved path. If it hand-resolved no path, run the range-diff again. When the rebase has finished, this rebase hand-resolved no path, and the range-diff is not all `=`, restore the regrouped tip with `git reset --hard "$TIP"`. Return to step 2. Do not push the feature branch, and do not merge. If the pass that follows adds no commit, stop the skill as step 2 describes.

A finished rebase writes new SHAs. The original branch still has the pre-rebase tip from step 3, so force-push this rebased tip there before merging. Lease against that pre-rebase remote tip (`origin/<branch>` after step 3). If the push is rejected, `git reset --hard "$TIP"` and stop. Do not merge.

```bash
PR_TIP=$(git rev-parse "origin/<branch>")
git push --force-with-lease="refs/heads/<branch>:$PR_TIP" origin HEAD:<branch>
git fetch origin <branch>
test "$(git rev-parse HEAD)" = "$(git rev-parse origin/<branch>)"
```

Skip this second force-push when this step did not rebase: step 3 already published this same commit. Still require `HEAD` and `origin/<branch>` to be equal before the merge. If they differ, stop. Do not merge a commit the pull request branch does not have.

After this step force-pushes a rebase it hand-resolved, stop this step and return to step 2. Do not merge that tip yet. A hand resolution from step 1 was already reviewed and is not this stop.

Merge only when `origin/master` is an ancestor of the feature branch, `HEAD` equals `origin/<branch>`, this step's rebase hand-resolved no path, and, if this step rebased, the range-diff was all `=` and the second force-push succeeded. A hand resolution from step 1 does not block this merge; that resolution was already reviewed. Stay on the feature branch.

Do not check out local `master` and push that branch. Do not push `master` with a fast-forward of the feature tip. Recent `master` history lands pull requests with a merge commit (`Merge pull request #<n>`). Use GitHub’s merge commit. Do not pass `--squash` or `--rebase`. Do not add `--force` on any `master` push.

Wait until GitHub checks on the pull request head are complete and green. If a required check is pending, wait for it. If a required check failed, or tests for the touched matrix IDs are missing or red, stop and do not merge.

```bash
git fetch origin <branch> master \
  && test "$(git rev-parse HEAD)" = "$(git rev-parse origin/<branch>)" \
  && git merge-base --is-ancestor origin/master HEAD \
  && gh pr checks <n> --watch \
  && git fetch origin <branch> master \
  && test "$(git rev-parse HEAD)" = "$(git rev-parse origin/<branch>)" \
  && git merge-base --is-ancestor origin/master HEAD \
  && gh pr merge <n> --merge
```

`gh pr checks` exits 8 while checks are still pending, so the merge gate uses `--watch` and waits until they finish. `--watch` must exit 0. If checks fail, stop and do not merge. After the wait, fetch again: if `HEAD` no longer equals `origin/<branch>`, or `origin/master` is no longer an ancestor of `HEAD`, do not merge. When `origin/master` moved, start this step again. If the block fails for another reason, stop the skill. Do not return to step 1 or step 2 unless a rebase in this step hand-resolved a path, which already returned above.

When the merge succeeds, tell the user the `master` SHA (`git fetch origin master && git rev-parse origin/master`), the commit subjects now on `master`, and the pull request URL. GitHub marks the pull request **Merged**. If it is still open, say so. Do not mark it closed through a “closed without merging” status. When the block fails, say that `master` was not updated.

After the merge, set the linked board item to **Done** with the recipe in [`docs/process/BOARD.md`](../../../docs/process/BOARD.md), and close the issue when the board doc says to. If the board write fails, post the handoff comment that doc requires.

## Report

In chat: how many review passes ran, what each pass fixed, the nits left untouched, the new commit list, the `master` SHA when step 4 ran, and that the pull request is **Merged** because its branch was published before that merge. Match the language of the user’s request.
