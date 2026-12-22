---
name: pr-integrate
description: >-
  Final integration of a pull request: rebase the branch onto master, then a
  fresh-context review-fix loop until only nits remain, then squash a small
  pull request to one commit or regroup a big pull request into a few logical
  commits, then fast-forward master to that tip. Use when the
  user asks to integrate a PR, do final integration, review-fix and merge,
  merge into master, or to run the review-fix loop.
  Parameter `review_fix: full | short | off` — configures review-fix loop
  strength. See the Review-fix strength section.
---

# Final PR integration

Land one pull request on `master` in this order. The prompt for the review subagent and the severity table are in [reference.md](reference.md).

A request that only names the review-fix loop runs the rebase and the review-fix loop, then stops. Regroup and the fast-forward run when the user asks to integrate, land, or merge the pull request.

## Review-fix strength

Parameter `review_fix: full | short | off` controls step 2 intensity. Default is **full**. Use `short` or `off` only when the caller names that strength.

| Strength | Loop behavior | When to use |
| --- | --- | --- |
| **full** | Up to 4 fresh-subagent passes until only nits remain. | Default, including when the caller does not name a strength. |
| **short** | At most **1** pass. Scope limited to rebase resolutions and regressions vs intent. If that pass adds no commit and leftovers are only nits (or empty), continue to regroup and fast-forward. Prompt variant: [reference.md § Short-pass prompt](reference.md#short-pass-prompt). | Caller names `review_fix: short`. |
| **off** | Skip step 2 entirely. Proceed directly to regroup (step 3), then fast-forward (step 4). | Caller names `review_fix: off`, and step 1 did not hand-resolve any conflict. |

### Conflict override

If step 1 hand-resolved any conflict, the effective strength is **at least `short`** — never stay on `off`. A caller that requested `off` is upgraded to `short`.

If `master` moves during the review-fix loop, or step 4 later finds that `origin/master` is not an ancestor of `HEAD`, rebase onto the new `origin/master`, resolve every conflict, and return to step 2. That return runs the loop again. If the rebase hand-resolved a conflict, the effective strength is at least `short`.

## Do not

- Land on any branch other than `master`. The landing branch is `master`.
- Force-push `master`.
- Create a merge commit. Do not run `gh pr merge`. Do not pass `--merge`, `--squash`, or `--rebase`. Landing is a fast-forward of `master` to the reviewed tip.
- Fast-forward `master` before the original pull request branch is at that same commit. GitHub then shows the pull request **Closed** instead of **Merged**.
- Resume the review subagent. Each pass is a new general-purpose subagent with a self-contained prompt.
- Hand the subagent the parent chat, discarded approaches, or a verdict that the diff is already fine.
- Deploy from the agent. A fast-forward of `master` is what publishes this repository through its normal GitHub and hosting hooks.
- Commit lockfile edits the review did not need. A lockfile that is already part of the reviewed tree stays, so the regrouped tip matches that tree.
- Land with `gh pr merge --squash`. Step 3 squashes a small pull request into one commit on the feature branch. Fast-forward `master`; do not create a merge commit.
- Require at least 3 commits, or split a small pull request so the history reaches that count.
- Close the pull request with a status call that records “closed without merging”.
- Start the review-fix loop before step 1 has made `origin/master` an ancestor of `HEAD`. A return from step 4 is the later path back into the loop.
- Abort a rebase, or stop the skill, because a commit replay stopped on conflicts. Resolve the conflicts and continue the rebase.
- Fast-forward `master` while GitHub checks on the pull request are pending or red, or while tests for the touched matrix IDs are missing or red.
- Leave the review-fix loop, regroup, or fast-forward while `origin/master` is not an ancestor of `HEAD`. Rebase onto the new `master`, resolve every conflict, and run the review-fix loop again.

## Scope

The pull request the user names. With no number, use the current branch’s open pull request whose base is `master`. Refuse a branch named `master`.

## Order

```
- [ ] 0. Identify the pull request, fetch origin/master, require a clean tree
- [ ] 1. Rebase the feature branch onto origin/master, resolve every conflict, and publish that tip before any review
- [ ] 2. Review-fix loop in a fresh subagent until a pass leaves only nits. If `master` moves during the loop, rebase, resolve every conflict, and run the loop again. A review-only request stops the skill here.
- [ ] 3. Squash a small pull request into one commit, or regroup a big pull request into 3–5 logical commits, keeping the reviewed tree, then force-push that tip to the original branch (skip if the user asked only for the loop)
- [ ] 4. Fast-forward master after checks are green (skip if the user asked only for the loop). Do not create a merge commit.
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

A finished rebase writes new SHAs. The patch may differ from the pre-rebase patch, including where a conflict was resolved. The review-fix loop reviews this patch. Do not require a range-diff of `=` here. Step 4 fast-forwards `master` only when `origin/master` is still an ancestor of the tip that loop reviewed. If `master` moved after that review started, rebase again, resolve every conflict, and run the review-fix loop again before any fast-forward.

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

## Master moved during review

`master` can move while the review-fix loop is running. Fetch `origin/master` before the first pass, before each later pass, and before leaving this step. If `origin/master` is already an ancestor of `HEAD`, continue the loop.

If it is not an ancestor, do not start the next pass on the old base. Fetch `origin/<branch>` and record this rebase before it starts. Do not reuse the `REMOTE_TIP` or `PRE_REBASE` values from step 1: review passes may already have pushed a newer tip.

```bash
PRE_REBASE=$(git rev-parse HEAD)
REMOTE_TIP=$(git rev-parse "origin/<branch>")
```

Rebase onto the new `origin/master` with the conflict rules in step 1. Resolve every conflict. Do not abort the rebase. Publish the rebased tip with a force-with-lease against this fresh `REMOTE_TIP`:

```bash
git push --force-with-lease="refs/heads/<branch>:$REMOTE_TIP" origin HEAD:<branch>
git fetch origin <branch>
test "$(git rev-parse HEAD)" = "$(git rev-parse origin/<branch>)"
```

If the push is rejected or the SHAs differ, `git reset --hard "$PRE_REBASE"` and stop. After a successful push, run this review-fix loop again from a fresh pass. A clean rebase still runs that loop: the commits that landed on `master` were outside the diff the earlier passes reviewed. A range-diff of `=` does not skip it. If the rebase hand-resolved a conflict, name those resolutions in the next prompt, and keep the effective strength at least `short`.

If that rebase drops the feature commits, `git reset --hard "$PRE_REBASE"` and stop. Do not regroup, and do not fast-forward `master`, until the loop that follows the rebase leaves only nits.

## Step 2: Review-fix loop

Start this step after step 1, with `origin/master` an ancestor of `HEAD`. A return because `master` moved publishes the rebased tip first, and this loop reviews that tip.

Determine the effective strength from the Review-fix strength section. Record whether step 1 hand-resolved any conflict — if so, the effective strength is at least `short` (never `off`). Before the first pass, fetch `origin/master`. If it moved, take the rebase in **Master moved during review** before that pass.

### Strength: off

When the effective strength is `off`, skip the passes. Fetch `origin/master`. If it is not an ancestor of `HEAD`, rebase and run the review-fix loop as **Master moved during review** describes, at least at `short` when that rebase hand-resolved a conflict. Otherwise proceed to step 3. The caller named `off`, and step 1 did not hand-resolve any conflict.

### Strength: short

When the effective strength is `short`, run **at most 1 pass** with the short-pass prompt from [reference.md § Short-pass prompt](reference.md#short-pass-prompt). The short-pass scope is limited to rebase resolutions and regressions vs intent.

1. Start a **new** general-purpose subagent (`run_in_background: false`). Do not set `resume`. Paste the short-pass prompt from [reference.md](reference.md), filled in. Include the intent brief, the base, the branch, and any rebase resolutions from step 1.
2. Wait for it. Read the commits it added (`git show`) and its list of leftover items.
3. Classify leftovers with the table in [reference.md](reference.md). The parent's classification wins when it disagrees with the subagent's tag.
4. After the pass, fetch `origin/master`. If it is not an ancestor of `HEAD`, rebase and restart this loop as **Master moved during review** describes. Do not stop the loop, regroup, or fast-forward on the old base.
5. If the pass **adds no commit** and leftovers are only nits (or empty), stop the loop. Stop the skill if the user asked only for the review-fix loop. Continue to step 3 if the user asked to integrate, land, or merge.
6. If the pass fixed something or a must-fix remains, **do not start another pass**. If a must-fix remains, stop the skill and report it. Do not regroup or fast-forward. When no must-fix remains, stop the loop. Stop the skill if the user asked only for the review-fix loop. Continue to step 3 if the user asked to integrate, land, or merge.

### Strength: full (default)

Repeat up to four times.

1. Start a **new** general-purpose subagent (`run_in_background: false`). Do not set `resume`. Do not use the bugbot or security-review subagents for this loop. Paste the prompt from [reference.md](reference.md), filled in. Include the intent brief, the base, the branch, any rebase resolutions from step 1 or step 4, and — from pass 2 on — the SHAs and one-line fixes from earlier passes, as facts to re-check.
2. Wait for it. Read the commits it added (`git show`) and its list of leftover items.
3. Classify leftovers with the table in [reference.md](reference.md). The parent’s classification wins when it disagrees with the subagent’s tag.
4. After the pass, fetch `origin/master`. If it is not an ancestor of `HEAD`, rebase and restart this loop as **Master moved during review** describes. Do not apply item 5 or item 6 on the old base.
5. Otherwise, when a pass **adds no commit** and every leftover is a nit, stop the loop. Stop the skill if the user asked only for the review-fix loop. Continue to step 3 if the user asked to integrate, land, or merge.
6. When a pass fixes something, or a must-fix was missed or mistagged, start the next pass from scratch. Name the missed bug in the prompt. Before that pass, fetch `origin/master` and rebase first if it moved. The parent does not edit the product code during the loop unless the same must-fix survives two passes; then the parent fixes that one item, commits, pushes, and runs one more fresh pass.

After four passes, any remaining must-fix stops the skill. Report it. Do not regroup or fast-forward. A restart because `master` moved starts a new loop and a new count of four passes.

### Return after master moved

A return because `master` moved starts this loop again. Keep the strength already in force, except never `off`, and use at least `short` when the rebase hand-resolved a conflict. A pass that then commits a fix stays in the loop. A later pass that adds no commit and leaves only nits continues to step 3 when the user asked to integrate, land, or merge. Before that continue, fetch `origin/master` again. If `master` moved during this loop too, rebase and run the loop again.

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

`PARENT` is the `master` commit the reviewed tip already contains. Fetch `origin/master` before the reset. If `origin/master` is not an ancestor of `HEAD`, do not regroup. Rebase, resolve every conflict, and return to step 2 as **Master moved during review** describes. After that loop leaves only nits, start this step again. When `origin/master` is an ancestor of `HEAD`, `PARENT` is `origin/master`. Soft-reset onto `PARENT`. A soft reset onto a `master` commit that `HEAD` does not contain keeps the old tree and drops the newer `master` changes. Fast-forwarding that result publishes the drop. Do not rebase inside the regroup itself. A rebase changes the reviewed tree, so it belongs in the step that then runs the review-fix loop again.

Read `git diff --name-status origin/master...HEAD` and decide the commit count from the size of the pull request. Do not require a minimum of 3 commits.

- A small pull request, or a pull request that is one concern, becomes **one** commit. Squash review-fix commits into that commit. Do not split it to make the history look larger.
- Use **3–5** commits only when the pull request is big and contains several large changes. One commit is one of those large changes, with the tests and docs that belong to it.
- A pull request that is neither small nor big keeps a reasonable count: one commit, or two when the second change is large and separate. Do not pad the count.
- Past 5, fold the smallest related groups together. Do not split files to hit a count.
- Order groups so earlier commits are the ones later groups build on.

Stay on the feature branch. Never run these resets on `master`.

```bash
git reset --soft "$PARENT"
git reset --mixed
```

The mixed reset unstages the reviewed tree and leaves those files in the working tree. For a small pull request, `git add` the whole tree and make one commit. For a big pull request, `git add` each group and commit it. The last commit is whatever remains. If the working tree is already clean, do not create an empty commit.

After the last commit, the tip tree must be the reviewed tree:

```bash
test "$(git rev-parse 'HEAD^{tree}')" = "$TREE"
```

If the test fails, `git reset --hard "$REVIEWED"` and stop. Do not push.

Commit subjects follow recent `master` history (`fix(ui): …`, `feat: …`) and stay English. Do not put Han characters in a commit subject. Add a body line only when the subject does not say why. Do not add a `Co-authored-by` trailer; the commit hook adds it.

Force-push that tip to the original pull request branch before any fast-forward. GitHub marks the pull request **Merged** only when this branch’s head commit is the commit that lands on `master`. Fast-forwarding while the pull request head is still the old history can leave the pull request **Closed** instead of **Merged**.

Force-with-lease is the force-push. It is allowed only on the original feature branch, against the tip recorded above:

```bash
git push --force-with-lease="refs/heads/<branch>:$REMOTE_TIP" origin HEAD:<branch>
git fetch origin <branch>
test "$(git rev-parse HEAD)" = "$(git rev-parse origin/<branch>)"
```

If the push is rejected or the SHAs differ, `git reset --hard "$REVIEWED"` and stop. Do not run step 4, and do not push the feature branch without the lease. A rejected lease means the remote feature branch is not the tip this regroup started from.

Update the pull request body so the summary matches the new commits, and only after that push succeeds. Leave the draft state as it was. Do not fast-forward `master` until `origin/<branch>` is this tip.

## Step 4: Fast-forward master

Fetch `origin/master` again. Stay on the feature branch.

Run `git merge-base --is-ancestor origin/master HEAD`. Exit 0 means `origin/master` is already an ancestor of `HEAD`. Exit 1 means `master` moved. Any other exit means stop.

On exit 1, do not fast-forward. Fetch `origin/<branch>` and record `PRE_REBASE` and `REMOTE_TIP` from the current tip, as **Master moved during review** describes. Do not reuse the step 1 lease value. Rebase onto `origin/master` with the conflict rules in step 1. Resolve every conflict. Do not abort the rebase. Publish the rebased tip with a force-with-lease against that fresh `REMOTE_TIP`. If the push is rejected or the SHAs differ, `git reset --hard "$PRE_REBASE"` and stop. After a successful push, return to step 2 and run the review-fix loop again. A clean rebase returns too: the new `master` commits were not in the diff that loop already reviewed. Do not fast-forward from that rebased tip in this step. After the later loop leaves only nits, regroup again, then start this step again.

Fast-forward only when `origin/master` is an ancestor of the feature branch and `HEAD` equals `origin/<branch>`. Stay on the feature branch. Do not check out local `master` and push that branch. `git pull --ff-only` can succeed from a local `master` that is already ahead, and a later `git push origin master` then publishes commits this skill did not review. Push the feature tip with a non-force refspec. Do not add `--force` or a leading `+` on the `master` push. Do not run `gh pr merge`. Do not create a merge commit.

Wait until GitHub checks on the pull request head are complete and green. If a check is pending, wait for it. If a check failed, or tests for the touched matrix IDs are missing or red, stop and do not fast-forward.

```bash
git fetch origin <branch> master \
  && test "$(git rev-parse HEAD)" = "$(git rev-parse origin/<branch>)" \
  && git merge-base --is-ancestor origin/master HEAD \
  && gh pr checks <n> --watch \
  && git fetch origin <branch> master \
  && test "$(git rev-parse HEAD)" = "$(git rev-parse origin/<branch>)" \
  && git merge-base --is-ancestor origin/master HEAD \
  && git push origin HEAD:master
```

`gh pr checks` exits 8 while checks are still pending, so the gate uses `--watch` and waits until they finish. `--watch` must exit 0. If checks fail, stop and do not fast-forward. After the wait, fetch again. If `HEAD` no longer equals `origin/<branch>`, stop. If `origin/master` is no longer an ancestor of `HEAD`, do not push. Rebase, resolve every conflict, publish the tip, and return to step 2 so the review-fix loop runs again. If the push is rejected, or the block fails for another reason, stop the skill and say that `master` was not updated. Do not fall back to `gh pr merge`, and do not create a merge commit.

When the fast-forward succeeds, tell the user the `master` SHA (`git fetch origin master && git rev-parse origin/master`), the commit subjects now on `master`, and the pull request URL. The pull request head and `master` are the same commit, so GitHub marks the pull request **Merged**. If it is still open, say so. Do not mark it closed through a “closed without merging” status. When the block fails, say that `master` was not updated.

After the fast-forward, set the linked board item to **Done** with the recipe in [`docs/process/BOARD.md`](../../../docs/process/BOARD.md), and close the issue when the board doc says to. If the board write fails, post the handoff comment that doc requires.

## Report

In chat: how many review passes ran, what each pass fixed, the nits left untouched, the new commit list, the `master` SHA when step 4 ran, and that the pull request is **Merged** because its branch was published before that fast-forward. Match the language of the user’s request.
