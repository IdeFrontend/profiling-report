---
name: import-issue
description: >
  Import Issue. Duplicate a cann/asc-vscode GitCode issue into
  IdeFrontend/profiling-report on demand. Use when the user asks to import,
  copy, mirror, or duplicate an asc-vscode issue, or asks whether that issue
  already has a copy in profiling-report. Do not run this skill just because
  a chat mentions asc-vscode.
---

# Import Issue

On-demand only. Not every [cann/asc-vscode](https://gitcode.com/cann/asc-vscode) issue belongs in profiling-report, including issues assigned to this team. Copy one only when the user asks.

## Steps

1. Read the GitCode issue the user named (`https://gitcode.com/cann/asc-vscode/issues/<n>`): title, body, and comments that change the report. If the API or page is blocked, open the issue in a browser and read it there. Do not invent missing text.

```bash
curl -fsSL "https://api.gitcode.com/api/v5/repos/cann/asc-vscode/issues/<n>"
curl -fsSL "https://api.gitcode.com/api/v5/repos/cann/asc-vscode/issues/<n>/comments"
```

2. Search [IdeFrontend/profiling-report](https://github.com/IdeFrontend/profiling-report) for an existing copy. Run all three searches. GitHub search requires every query term, so a copy that uses only one reference form is missed by the other searches. Omitting `--state` searches both open and closed issues.

```bash
gh search issues --repo IdeFrontend/profiling-report "gitcode.com/cann/asc-vscode/issues/<n>"
gh search issues --repo IdeFrontend/profiling-report "cann/asc-vscode#<n>"
gh search issues --repo IdeFrontend/profiling-report "asc-vscode/issues/<n>"
```

3. Read each search hit (`gh issue view <number> --repo IdeFrontend/profiling-report`). A copy duplicates that GitCode report: its body starts with `Reported in https://gitcode.com/cann/asc-vscode/issues/<n>.`, or it otherwise restates that same report. A hit that only cites the issue as related work is not a copy. If a copy exists, return its URL and stop. Do not open a second issue.
4. If none exists and the user asked to create the copy, create one GitHub issue. If the user only asked whether a copy exists, report that none exists and stop.

```bash
gh issue create --repo IdeFrontend/profiling-report --title "<English title>" --body-file <file>
```

## Copy contents

- GitHub title: English. If the GitCode title is not English, put the original title in the body.
- Body starts with `Reported in https://gitcode.com/cann/asc-vscode/issues/<n>.`
- Then the current behavior and the expected result. Add reproduction steps when the source issue has them.
- Keep facts from the source issue. Do not add a fix, assignee filter, or board status unless the user asked.

## Do not

- Scan asc-vscode for issues to copy.
- Copy an issue only because it is assigned to a profiling-report team member.
- Create a profiling-report issue for this skill's own docs or tooling work unless the user asks.
