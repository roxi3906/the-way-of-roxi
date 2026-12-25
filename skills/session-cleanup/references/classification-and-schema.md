# Session Cleanup Classification & JSON Schema

Read this reference when organizing detected cleanup candidates into structured JSON (`plan.json`) and interpreting user feedback (`decision.json`).

## Cleanup Actions

Use canonical action identifiers in JSON while rendering localized labels in the approval page:

- `archive`: Move a task-owned asset without overwrite into the main repository's Git-ignored private archive `<main-repository-root>/.ai/session-archive/<delivery-id>/`.
- `archive_session`: Archive a session or thread directly using the corresponding host tool's native session-management capability (for example, `t3_thread_organize` in T3 Code, the local conversation archive API in Antigravity, or an equivalent host session CLI/tool). Always specify `sessionName`, `sessionTool`, and the exact tool operation in `command`, and never invoke it without explicit approval. Only include actions genuinely supported by the item (for example, do not offer `archive` to the main repository private directory for a host-managed session thread that has no local file to move).
- Sessions without native archive support: When a session's host tool does not expose a native session-management archive capability, set `sessionArchiveUnsupported: true`, omit `archive_session` from `allowedActions`, set `defaultAction: "keep"` and `command: "none"`, and include `sessionName` and `sessionTool`. The approval page organizes these entries into a dedicated **Sessions Without Native Archive Tool** section (`manual_sessions`) for manual handling.
- `delete`: Permanently remove verified task-owned reproducible data, a clean worktree, a verified local/remote task branch, or stop a task-owned temporary service.
- `keep`: Leave the resource untouched.
- `transition`: Move a verified bound project-management work item to its workflow-resolved successful terminal state.

## Default Classification Strategy

Classify every detected task-owned item by resource type and assign its `defaultAction` and `classificationReason` before requesting approval:

1. **Non-reproducible assets & session records (`non_reproducible_assets`)** — default `archive`, `allowedActions: ["archive", "keep", "delete"]` (or include `"archive_session"` when the item is a session/thread managed by a host tool with native session-archiving support, plus optional `sessionTool` naming that tool):
   - Creative production materials, ideation drafts, and content briefs.
   - Architecture designs, technical proposals, RFCs, and system diagrams.
   - Thinking notes, research analyses, decision ledgers, and problem-solving writeups.
   - Implementation plans, rollout checklists, and session transcripts/records/threads.
   - Rationale: These artifacts capture original human/agent reasoning and cannot be reliably regenerated once deleted. When a session is managed by a host tool with native archive capability, expose `archive_session` so the user can choose to archive the session via that tool directly, archive its transcript to the private repo directory (`archive`), or keep it untouched (`keep`).

2. **Reproducible test, acceptance & ephemeral artifacts (`reproducible_artifacts`)** — default `delete`, `allowedActions: ["delete", "archive", "keep"]`:
   - Test data, test reports, and test mock/fixture datasets.
   - Acceptance reports, acceptance datasets, and captured verification screenshots/recordings.
   - Temporary caches, scratch outputs, and disposable execution logs.
   - Rationale: These outputs depend on the archived designs/plans or merged code and can be reproduced to a practical degree.

3. **Git branches & worktrees (`git_and_worktrees`)** — default `delete` when every core safety gate passes, `allowedActions: ["delete", "keep"]`:
   - Clean unoccupied task worktrees, local task branch, and remote head branch.
   - When any core Git, worktree, or archive safety gate fails, mark every core item `defaultAction: "keep"`, `blocked: true`, `risk: "HIGH"`, and `command: "none"`.

4. **Task-owned temporary services (`services`)** — default `delete` (stop service), `allowedActions: ["delete", "keep"]`:
   - For example, an `auto-develop` live report server owned by this delivery. Never target unrelated processes.

5. **Bound project-management work items (`work_items`)** — default `transition` when workflow metadata and acceptance evidence verify, `allowedActions: ["transition", "keep"]`:
   - If metadata, legal transition, or acceptance is unavailable, set `defaultAction: "keep"`, `blocked: true`, `risk: "HIGH"`, and `command: "none"`.

6. **Delegated sessions & paths on other machines (`remote_delegations`)** — default `keep`, `allowedActions: ["keep", "archive"]` (or `["keep", "archive_session", "archive"]` for delegated sessions when the linked host tool supports remote session archiving):
   - Group by machine/environment in metadata. Selecting `archive` records scope only and triggers a revision/re-verification pass on the target machine rather than cross-machine mutation.

7. **Protected & unknown content**:
   - Never default product source files, formal product docs already merged into base, credentials, or unknown/user-owned files to `delete` or `archive`. Keep them untouched (`defaultAction: "keep"`) and block removal of any containing worktree when unknown content is present.

## `plan.json` Schema (Version 1)

Store `plan.json`, `decision.json`, `approval.html`, and `service.json` together in a single Git-ignored private directory under the main repository (for example `<main-repository-root>/.ai/session-cleanup/<delivery-id>/`, verified ignored via `git check-ignore`).

```json
{
  "schemaVersion": 1,
  "language": "zh",
  "revision": 1,
  "generatedAt": "2026-12-25T10:00:00+08:00",
  "delivery": {
    "id": "pr-42-deadbeef",
    "title": "PR #42 会话清理方案",
    "summary": "PR #42 已确认合入 main，已完成只读检测并按默认策略分类。",
    "repository": "owner/repo",
    "mainRepoRoot": "/abs/main-repo",
    "archiveDir": "/abs/main-repo/.ai/session-archive/pr-42-deadbeef",
    "pr": {
      "number": 42,
      "url": "https://example.invalid/owner/repo/pull/42",
      "state": "merged",
      "baseBranch": "main",
      "headBranch": "feat/example",
      "remote": "origin",
      "headSha": "aaa111",
      "mergeSha": "deadbeef"
    }
  },
  "revisionNotes": "",
  "categories": [
    {
      "id": "non_reproducible_assets",
      "title": "不可重现资产与会话记录",
      "description": "创意制作、架构设计、思路整理、实施方案与会话记录，默认转移至主仓库私有目录归档。"
    }
  ],
  "items": [
    {
      "id": "item-1",
      "category": "non_reproducible_assets",
      "resourceType": "架构设计文档",
      "title": "审批服务设计方案",
      "pathOrRef": "/abs/worktree/.ai/plans/design.md",
      "targetPath": "/abs/main-repo/.ai/session-archive/pr-42-deadbeef/design.md",
      "defaultAction": "archive",
      "allowedActions": ["archive", "keep", "delete"],
      "risk": "LOW",
      "blocked": false,
      "blockedReason": "",
      "classificationReason": "架构设计与实施方案属于不可重现资产，默认归档到主仓库私有目录。",
      "evidence": "任务私有未跟踪文档；目标归档路径不存在且已确认被 Git 忽略。",
      "command": "mv -n /abs/worktree/.ai/plans/design.md /abs/main-repo/.ai/session-archive/pr-42-deadbeef/design.md",
      "recovery": "将归档文件移回原路径即可恢复。",
      "machine": "",
      "link": ""
    }
  ]
}
```

### Validation Rules

- `schemaVersion` must be `1`; `revision` must be a positive integer; `language` must be `"zh"` or `"en"` (custom UI copy may be supplied via `labels`).
- `delivery.id`, `delivery.title`, `delivery.mainRepoRoot`, `delivery.archiveDir`, and `delivery.pr.state` are required. `delivery.pr.url` and item `link`, when non-empty, must be credential-free `http:` or `https:` URLs.
- Every item must have a unique `id`, a `category` present in `categories`, non-empty `resourceType`, `title`, `pathOrRef`, `evidence`, `command`, and `recovery`.
- `defaultAction` must be one of `archive`, `archive_session`, `delete`, `keep`, `transition` and must appear in `allowedActions`.
- Optional `sessionName` (string) identifies the session's human-readable name when a cleanup item represents a session or thread.
- Optional `sessionTool` (string) identifies the corresponding host tool's session-management capability.
- Optional `sessionArchiveUnsupported` (boolean): when `true`, `allowedActions` must not include `archive_session`, `defaultAction` must be `"keep"`, and `command` must be `"none"`.
- `risk` must be `LOW`, `MEDIUM`, or `HIGH`.
- When `blocked` is `true`, `blockedReason` must be non-empty, `defaultAction` must be `"keep"`, and `command` must be `"none"`.

## `decision.json` Schema (Version 1)

Written atomically by the approval service when the user clicks the bottom action button:

```json
{
  "schemaVersion": 1,
  "mode": "revise",
  "revision": 1,
  "planHash": "<sha256>",
  "submittedAt": "2026-12-25T10:05:12.000Z",
  "globalComment": "测试报告保留一份归档，其余按方案执行。",
  "changedCount": 1,
  "commentCount": 2,
  "items": [
    {
      "id": "item-2",
      "defaultAction": "delete",
      "selectedAction": "archive",
      "changed": true,
      "comment": "保留本次压测结果以供后续对比"
    }
  ]
}
```

- `mode: "approve"` is only valid when `changedCount === 0`, `commentCount === 0`, and `globalComment === ""`.
- Any action change, per-item comment, or global comment forces `mode: "revise"` so the agent revises `plan.json` (re-checking safety gates and exact commands) rather than executing an unverified override directly.
