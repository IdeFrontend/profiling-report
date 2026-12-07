# Profiling Report Board (agent ops)

**Ops SSOT** for agents (Cursor, Codex, Claude Code, …). Behavior summary: [`AGENTS.md`](../../AGENTS.md) § Board workflow. Cursor always-on checklist: [`.cursor/rules/board-workflow.mdc`](../../.cursor/rules/board-workflow.mdc). Process pointer: [DEVELOPMENT.md](DEVELOPMENT.md) § Board workflow. Decision: [PROC-10](../context/decisions/PROC.md).

Canonical board: [Profiling Report Board](https://github.com/orgs/IdeFrontend/projects/1) (`IdeFrontend` org project **#1**).

Status column: `Backlog` → `Ready` → `In progress` → `In review` → `Done`.

## Prerequisites

1. **Project scope** — `gh project *` (item-add / item-list / item-edit) and any GraphQL that names the project (`projectItems { nodes { project { number } } }`) need the `project` scope (includes `read:project`). If calls fail with `INSUFFICIENT_SCOPES` / missing `read:project`, run:
   ```bash
   gh auth refresh -s project
   ```
   Confirm with `gh auth status` (look for `project` / `read:project`). **Caveats:**
   - `gh issue view` / `gh pr view --json projectItems` silently returns `[]` (exit 0) without `read:project` even when the item **is** on a board — do **not** gate on that JSON field.
   - Repo-scoped GraphQL `projectItems { totalCount }` works **without** `project` scope, but counts cards on **any** project — it does **not** prove membership on org project `#1`. Use it only as a weak smoke check; the § A step-2 `item-list` filter is the real gate.
2. **`gh` version floors** (check with `gh --version`):
   - `gh issue create --parent`: **≥ 2.94.0** (Issues 2.0 / [cli/cli#13057](https://github.com/cli/cli/pull/13057)). Older: use the GraphQL `addSubIssue` fallback below.
   - Name-based `gh project item-edit … --url --field --value`: **≥ 2.97.0** ([cli/cli#13807](https://github.com/cli/cli/pull/13807)). On 2.46–2.96, use the **node-id** `item-edit` path below (no `--url` / `--field` / `--value`).

## A — PR-bound chat work

When the chat is clearly headed to a PR:

1. Resolve the board issue for this work (existing GitHub issue already on project `#1`, or create one — see below).
2. **Add both the issue and the PR** to project `#1`, then verify they are on **that** board before treating the PR as submitted:
   ```bash
   gh project item-add 1 --owner IdeFrontend --url <issue-or-pr-url>
   # Require project scope — proves org project #1 (not merely "on some project"):
   gh project item-list 1 --owner IdeFrontend --format json --limit 200 \
     --jq '.items[] | select(.content.number == <N>)'
   ```
   The `item-list` filter must print a row for the issue **and** a row for the PR. If it fails with missing `project` / `read:project`, run `gh auth refresh -s project` (or hand off — see below); do **not** treat a non-zero repo-scoped GraphQL `projectItems.totalCount` as enough (that only means “on some project”). Optional weak smoke (any project): GraphQL `issue` / `pullRequest { projectItems(first:1) { totalCount } }` — useful only when `item-list` is unavailable and you are already escalating.
3. Keep Status in sync with the PR:
   - coding / branch exists → **In progress**
   - PR opened / awaiting review → **In review**
   - PR merged, or work abandoned/closed → **Done** (close the issue when Done)
4. Link the PR to the issue (`Fixes #N` / `Closes #N` or an explicit link).

**If there is no board issue yet:** create a repo issue (`IdeFrontend/profiling-report`) with a clear title/body, add it to project `#1`, set Status **`In progress`**, then follow the Status map above.

**If board write fails** (missing `project` scope, org OAuth App restriction on third-party tokens, `Resource not accessible by integration` / `Could not resolve to a ProjectV2`): do **not** leave the work off the board without a handoff. Post a short comment on the PR/issue with the URLs and ask someone with board access to run `item-add` for the issue **and** the PR and set Status to match step 3 (normally **In review**). Retry when credentials allow (`gh auth refresh -s project` when interactive).

Skip for pure Q&A, local-only experiments, or when the user said not to open a PR / issue.

## B — Open question the agent cannot decide

During board work, if Product/user must decide and the agent cannot choose safely:

1. Create a **sub-issue** of the parent, labeled **`needs-decision`**, body = question + context + options:
   - **Preferred (`gh` ≥ 2.94.0):**
     ```bash
     gh issue create --repo IdeFrontend/profiling-report \
       --parent <N> --label needs-decision \
       --title "<short question>" --body "<question + context + options>"
     ```
   - **Fallback (older `gh`):**
     ```bash
     PARENT_ID=$(gh issue view <N> --json id --jq .id --repo IdeFrontend/profiling-report)
     CHILD_URL=$(gh issue create --repo IdeFrontend/profiling-report \
       --label needs-decision --title "<short question>" --body "<question + context + options>")
     CHILD_ID=$(gh issue view "${CHILD_URL##*/}" --json id --jq .id --repo IdeFrontend/profiling-report)
     gh api graphql -f query='
       mutation($parent:ID!,$child:ID!) {
         addSubIssue(input:{issueId:$parent, subIssueId:$child}) {
           issue { number }
         }
       }' -f parent="$PARENT_ID" -f child="$CHILD_ID"
     ```
2. Add it to project `#1`, set Status **`Ready`** (waiting on Product).
3. Pause only the blocked slice; do not invent product truth.
4. Do **not** poll or `/loop`. **Single resume trigger** ([#302 clarification](https://github.com/IdeFrontend/profiling-report/issues/302#issuecomment-7322559202)): resume when the user says the answer landed (or equivalent). That user ping is the observe channel — Status → **Done** alone does not wake the agent.
5. On resume (after that ping): read the sub-issue comments and Status, then implement on the parent task from the answer in comments (Status **Done** is expected but not a second wake signal). For lasting product rules, also run the resolve-open-questions checklist (specs + `docs/context/decisions/` + remove from `questions/`).
6. After implementing: set the sub-issue Status to **`Done`**, close it, and **remove** the `needs-decision` label. Parent stays **In progress** while waiting unless the whole task is blocked.

## Project IDs + working `gh` recipes

Cached convenience ids (re-check after Status field recreation):

- Project id: `PVT_kwDODdk5As4Bp9es`
- Status field id: `PVTSSF_lADODdk5As4Bp9eszhoWrkg`
- Status options: Backlog `f75ad846` · Ready `61e4505c` · In progress `47fc9ee4` · In review `df73e18b` · Done `98236657`

```bash
# Re-derive field / option ids when the cache may be stale
gh project field-list 1 --owner IdeFrontend --format json

# Add issue/PR to the board (no field ids — number + owner + url only)
gh project item-add 1 --owner IdeFrontend \
  --url https://github.com/IdeFrontend/profiling-report/issues/<N>

# Look up the project *item* id for that issue
gh project item-list 1 --owner IdeFrontend --format json --limit 100
# take .items[] where .content.number == <N> → .id

# Set Status by issue URL — name-based (gh ≥ 2.97.0)
gh project item-edit 1 --owner IdeFrontend \
  --url https://github.com/IdeFrontend/profiling-report/issues/<N> \
  --field Status --value "In progress"

# Set Status by node ids — works on gh 2.46+ when name-based flags are missing
gh project item-edit --id <item-node-id> \
  --project-id PVT_kwDODdk5As4Bp9es \
  --field-id PVTSSF_lADODdk5As4Bp9eszhoWrkg \
  --single-select-option-id 47fc9ee4
```

## Do not

- Create board issues for every chat by default.
- Open or leave a PR-bound chat with the issue or PR missing from project `#1` **without a posted handoff comment**, or skip Status updates when an item already exists.
- Guess Product answers instead of filing a `needs-decision` sub-issue.
- Poll / `/loop` waiting for question answers.
- Skip the in-repo decision log when a board answer is product-normative.
