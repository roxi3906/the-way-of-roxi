---
name: session-cleanup
description: Use for session cleanup after a pull request is merged, including 会话清理, PR 合并后清理, 收尾清理, remote and local branch deletion, clean worktree removal, classifying and archiving session records and non-reproducible assets, reviewing reproducible test/acceptance data, presenting an interactive JSON-backed approval web page, applying cleanup approval revisions, and listing delegated sessions and paths on other machines. Verify merge and ownership evidence, classify by resource type with default cleanup actions, and require explicit approval before mutation. Do not use for ordinary development, an open or merely closed PR, standalone cache or disk cleanup without a merged delivery, branch creation, committing, pushing, PR preparation, authoring or modifying this skill itself, or general Git questions.
---

# Session Cleanup

Own the complete cleanup lifecycle for a merged delivery: read-only detection, structured resource classification, a JSON-backed Marrs Green approval web page (with text fallback), explicit approval or revision loop, exact execution, and read-back. Loading this Skill, a merged PR, a general cleanup request, delivery authorization, or a `tpad` marker does not approve mutations.

Maintain this skill's instructions and metadata in English. Communicate and render cleanup plans and approval pages in the user's preferred language while preserving commands, paths, tags, identifiers, and branch names.

## Route And Scope

- Apply to cleanup of a delivery whose PR is confirmed merged, including its branches, worktrees, task-owned documents, session records, development/test/acceptance data, temporary services, threads, delegated remote items, and confirmed bound project-management work items.
- Yield ordinary development, review, branch creation, commits, pushes, and PR preparation to the repository workflow. Do not turn an open, reopened, or merely closed PR into a cleanup candidate.
- Reuse the current delivery's established repository, PR, worktree, branch, ledger, and binding evidence. Do not infer a new project-management binding from a similar title, and do not start development-start interviews.
- Use only confirmed bindings from session or delivery records, PR metadata, task artifacts, or explicit user context. Include the `tapd-sync` parent and task-scoped children, including marker-authorized or suspended bindings. Never create or match a work item merely because cleanup is requested.
- If this delivery used `auto-develop`, stop only its task-owned report service through its documented status/stop commands when included in the approved plan. Never kill unrelated processes.

## Detect Before Planning

Detection is read-only. Do not fetch with prune, delete, move, transition, archive, or otherwise mutate during this phase.

### Delegations To Other Machines

1. Trace this delivery's delegation history from the originating session, task records, handoffs and returned reports. Follow nested delegations, retries and work sent to existing sessions, including completed, failed and cancelled attempts. Check older activity even when no tasks are pending. A matching title, branch or path alone is insufficient. Omit unrelated sessions and paths entirely, even from exclusion notes.
2. Resolve each target machine and session from existing authorized records. In T3, follow `remoteChild` and `delegatedFrom`, resolve the environment with `t3_environment_links` and scope `t3_thread_read` to the target `environmentId` and `threadId`. Page through relevant `activity` and use the returned `link` verbatim. Reading a child's final result marks it delivered, so rely on parent records for undelivered results. Never initiate a new connection, start work or send messages for inventory. VM access requires explicit user authorization and the named container.
3. Collect the worktree and exact task-related paths inside and outside it, including reports, screenshots, logs, temporary data and archives. Distinguish current verification from historical mentions. Deduplicate sessions by environment and session ID, and paths by environment and native absolute path. Retain all referring sessions and keep copies on different machines distinct.
4. Treat these remote sessions and paths as a separate manual archive list. Keep them out of executable cleanup commands, including temporary data deletion and worktree removal. Preserve any containing or shared resource whose removal would affect them. Independent local cleanup can proceed through its usual gates. Apply the normal branch checks to the PR's Git remote.

### Delivery And Remote Branch

1. Read the PR from the hosting platform and verify `merged`, not just `closed`. Record the base repository and branch, head repository and branch, PR head SHA, merged SHA, and merge commit SHA when available. Stop branch and data cleanup if identity or merged state is unresolved.
2. Resolve the Git remote from the PR head repository and local branch upstream evidence; never assume `origin`. For a fork, the deletion target is the head repository, never the base repository.
3. Use a read-only remote query such as `git ls-remote --heads <remote> <branch>` and hosting metadata to compare the current head with the merged PR head. A branch that advanced after merge is `[BLOCKED]`; preserve all branch tips. An already absent branch is reported as already absent, without a deletion command.
4. Confirm the candidate is neither the default nor base branch and is not protected. If protection or repository identity cannot be resolved, mark remote deletion `[BLOCKED]`.

### Local Branch And Worktrees

1. Resolve the main repository root using `git worktree list --porcelain` and `git rev-parse --git-common-dir`; do not assume the current worktree is the main checkout.
2. Enumerate every worktree and branch using `git worktree list --porcelain`, `git branch -vv`, and `git status --porcelain=v1 --untracked-files=all --ignored=matching` in each candidate worktree. Record the current checkout and every other checkout of the task branch.
3. Inspect staged, unstaged, untracked, and ignored files. Classify only task-owned files with session, ledger, PR, or path evidence. Unknown or user-owned content stays untouched and blocks removal of its containing worktree.
4. Compare the local branch tip with the merged PR head. It is deletable only when its tip is the PR head or an ancestor of it, with no unmerged or unpushed commits. Use `git merge-base --is-ancestor <local-branch> <pr-head-sha>` plus the log and upstream evidence; a squash-merged PR does not make new post-PR commits safe.
5. Never delete a branch still checked out in a worktree. Plan clean worktree removal first, run later commands from the main repository root, and re-check occupancy before local branch deletion. Never substitute `git branch -D`, `git worktree remove --force`, or a force push for a failed safety check.

### Documents, Session Records, And Development Data

1. Inventory task-created or task-used creative assets, architecture designs, thinking notes, implementation plans, research reports, decision ledgers, session records, test data/reports/mocks, acceptance reports/data, screenshots, generated files, scripts, logs, caches, and temporary databases.
2. Leave product documentation, source files, and documents already tracked in the merged PR or base branch in place. Do not move the product's source of truth into a private archive.
3. Apply the default classification strategy documented in [classification-and-schema.md](references/classification-and-schema.md):
   - **Archive to main repository private directory (`archive`)**: Default for non-reproducible assets and session records — creative production materials, architecture designs, ideation/thinking notes, implementation plans, decision ledgers, research writeups, and session records. Move them without overwrite into `<main-repository-root>/.ai/session-archive/<delivery-id>/`, where `<delivery-id>` uses safe components such as `pr-42-<short-merge-sha>`, never raw branch text or path traversal.
   - **Archive session via host tool (`archive_session`)**: Whenever cleanup involves sessions or threads, include `sessionName` and check whether the corresponding host tool provides native session-management archiving (such as `t3_thread_organize` in T3 Code, conversation archive APIs in Antigravity, or an equivalent host tool). When supported, expose `archive_session` with `sessionTool` and the exact tool operation—and omit `archive` when the session is not a local file that can move into the main repository private directory. When the tool does not support native session archiving, set `sessionArchiveUnsupported: true`, `defaultAction: "keep"`, and `command: "none"` so the approval page groups it into the dedicated manual-session section.
   - **Delete directly (`delete`)**: Default for task-owned reproducible artifacts that depend on the archived designs/plans or merged code — test data, test reports, test mock/fixture data, acceptance reports, acceptance data, verification screenshots, caches, and temporary logs.
   - **Keep as is (`keep`)**: Default for merged/tracked product files, unknown or user-owned files, `[BLOCKED]` safety-gate failures, credentials, and delegated remote items.
4. Before archiving, verify the destination is inside the main repository, `git check-ignore -q -- .ai/session-archive/<delivery-id>/` succeeds, and `git ls-files -- .ai/session-archive/` returns no tracked entries. If the archive is not ignored, include an exact approved addition of `/.ai/session-archive/` to the main repository's `.git/info/exclude`; do not edit tracked `.gitignore` without separate explicit authorization.
5. Check every source and destination. Never overwrite an existing archive file. A collision, unresolved ownership, tracked archive entry, or destination outside the main repository marks the move and all dependent core Git, worktree, and document cleanup `[BLOCKED]`.
6. Preserve binding records, pending-transition evidence, non-reproducible data, credentials, and unknown files. Keep binding and audit evidence outside every worktree being removed until all required read-backs finish.

## Produce The Structured Plan And Approval Web Page

Before any mutation, build the complete classified plan and submit it for explicit user approval. A previous general cleanup request is not approval of this plan.

Read [classification-and-schema.md](references/classification-and-schema.md) and [approval-web-service.md](references/approval-web-service.md) before generating `plan.json` and starting the local approval server.

### Interactive Approval Web Page (Default Path)

1. Group every detected item by resource type in a validated private `plan.json` stored inside a Git-ignored directory under the main repository (for example `<main-repository-root>/.ai/session-cleanup/<delivery-id>/plan.json`). Include each item's default action (`archive`, `delete`, `keep`, or `transition`), legal candidate `allowedActions`, risk tag (`LOW`, `MEDIUM`, `HIGH`), `blocked` gate state, ownership evidence, exact command, and recovery note.
2. Start the bundled zero-dependency Node.js approval service (`scripts/serve-cleanup-approval.mjs start`) relative to the installed Skill directory. Share the verified `http://127.0.0.1:<port>/` link and a compact summary with the user so they can review the Marrs Green approval page grouped by cleanup action, adjust any item's cleanup action via its capability-scoped two-click icon button group (which confirms on the second click and immediately moves the item into its target group), and enter item-level or global comments.
3. Wait for the user's decision via `scripts/serve-cleanup-approval.mjs wait` (and handle the copyable receipt fallback in `decision.json` if the host runtime times out or does not hold a long-running waiter):
   - When the user makes **no changes and enters no comments**, the bottom CTA submits **Approve & Execute Cleanup** (`mode: "approve"`). Proceed to revalidation and execution.
   - When the user makes **any action adjustment or enters any comment**, the bottom CTA automatically switches to **Adjust Plan** (`mode: "revise"`). Do **not** execute any mutation; read `decision.json`, re-run affected safety gates and command generation, write an updated `plan.json` (`revision + 1`) so the open browser tab auto-refreshes via SSE, and wait for final unmodified approval.
4. Always stop the approval service (`scripts/serve-cleanup-approval.mjs stop`) once cleanup completes or is cancelled; keep `plan.json`, `decision.json`, and the offline `approval.html` snapshot for auditability.

### Risk-Tagged Text Plan Contract (And Fallback)

Every item in `plan.json` and any text-mode fallback (used when Node.js or local browser access is unavailable, or when a prompt requests a direct plan review without running tools) MUST carry:

- An action tag: `[DELETE]`, `[MOVE]`, `[KEEP]`, `[ARCHIVE]`, `[TRANSITION]`, or `[MODIFY]`.
- Exactly one risk tag: `[LOW]`, `[MEDIUM]`, or `[HIGH]`.
- `[BLOCKED]` when a safety gate fails, plus the evidence and resolution required to unblock it.
- Delivery-ownership evidence, default classification rationale, the exact command or platform operation, and a recovery or rollback note. Use `Command: none` for an item that must not execute.

Use this text shape when rendering directly in chat:

```text
- [MOVE] [LOW] <task-document> -> <main-root>/.ai/session-archive/<delivery-id>/
  Evidence: <task-owned untracked document; destination absent and ignored>
  Command: <exact no-overwrite move command>
  Recovery: move the archived file back to its recorded source
- [DELETE] [MEDIUM] <remote>/<task-branch>
  Evidence: <merged PR head unchanged; non-base, non-default, non-protected head branch>
  Command: git push <remote> --delete <task-branch>
  Recovery: restore the recorded PR head SHA as a new branch if the hosting policy permits
```

Risk meanings:

- `[LOW]`: reversible archive moves with no overwrite, or deletion of verified task-owned reproducible test/acceptance/temporary data.
- `[MEDIUM]`: verified clean worktree removal, local or remote task-branch deletion, and authorized external transitions whose target and scope are fully resolved.
- `[HIGH]`: unpushed or post-merge commits, dirty or occupied worktrees, non-reproducible or unknown data, ambiguous ownership, destructive commands, or unresolved external state. Keep these items untouched unless a revised plan resolves the evidence and receives explicit approval for that exact high-risk action.

When every branch gate passes, the plan MUST include separate `[DELETE] [MEDIUM]` entries for the remote head branch and the local task branch. Do not downgrade them to an optional reminder. Core Git, worktree, and document cleanup is all-or-nothing by default: if any of their gates fails, mark every core item `[KEEP] [HIGH] [BLOCKED]` with `Command: none`. Independent non-core items may remain separately actionable when their own evidence passes and the plan clearly separates them; an unavailable bound work item does not block otherwise safe core cleanup. A user-requested partial core cleanup requires a revised plan and explicit approval of that exact scope.

If detection or execution reveals a new item, changed state, or a need for different commands, stop and submit a revised plan for approval. Do not silently expand scope.

## Bound Work Items

For each confirmed bound item, list its platform, stable identifier or link, current status, proposed action and target status, and exact read and mutation operations. Resolve a successful terminal state from the item type and current project workflow; never assume a label such as `Done` is terminal. Default an accepted nonterminal item to that verified successful state unless the user requests a different cleanup-specific action, which must appear in the approved plan.

Do not close unrelated children or a parent that still covers unfinished work outside this delivery. If the platform, item, workflow, legal transition, or acceptance evidence is unavailable, use `[KEEP] [HIGH] [BLOCKED]`, explain the reason, and invent neither a target state nor a mutation command. Continue only independent items explicitly covered by the approved plan.

## Execute And Verify Approval

1. Obtain explicit approval of the complete item list and exact commands (either an unmodified `mode: "approve"` submission from the approval page matching the latest `planHash`, or explicit chat approval in text fallback mode). Approval of one item does not authorize others.
2. Change to the main repository root before removing a worktree. Immediately before each mutation, revalidate its PR head, remote head, local ancestry, worktree cleanliness, occupancy, archive destination, and item state as applicable. For a work-item transition, run the approved current-item read and current-workflow terminal-state resolution again, in that order, and stop unless both still match the approved plan. Stop on any difference.
3. Execute only approved commands in their approved order: stop task-owned services, add an approved ignore rule if needed, archive documents/session records and evidence, remove approved reproducible test/acceptance/ephemeral data, remove clean worktrees, delete the local branch, delete the remote head branch, then perform approved thread or work-item operations. A different order required by dependencies must be explicit in the plan.
4. Use no-overwrite moves and ordinary safe Git deletion. Do not use force flags, broad clean/reset/prune commands, wildcard paths, or recursive deletion against an unresolved directory.
5. Read back every mutation where the platform supports it. Confirm archive files at their destination, worktree and local-branch absence, remote-branch absence or recorded pre-absence, service stop, thread state, and work-item status. A command sent or an attempted transition is not success.
6. If a read-back fails, report that item's final state as unverified and preserve recovery evidence. Do not let successful independent actions prove an unverified action succeeded.

Finish with completed, already absent, unchanged, blocked, and unverified items separately. Include the absolute archive path, recorded PR and branch SHAs for recovery, every failed or skipped approved action, and the next recovery condition. Do not claim full cleanup while any planned item remains unresolved.

## Manual Archive Choices

Group by machine and environment. Give each session and each path a separate stable choice number, initially unchecked (or defaulted to `keep` in `plan.json`). For sessions show the direct link, delegated task and current state. For paths show the owning session number(s), absolute path in the machine's native format, purpose and verification state. Use `[KEEP]` with a risk tag and `Command: none`. Include this list even when local cleanup is blocked or already finished.

- Offer verified, inactive, task-owned items for manual selection. Ask which numbers the user wants to archive. Selecting a session never selects its files or other sessions. General cleanup approval selects nothing. Keep unselected items untouched, including those inside a selected directory.
- For offline machines, incomplete history, missing identifiers, active work or uncertain ownership, retain known links and last-known paths as `[KEEP] [HIGH] [BLOCKED]` with the missing check. Never invent a link or path. Report verified absence and already archived items separately. If no delegation is evidenced, a short coverage note suffices.
- A selection defines scope only. If asked to perform the archive, recheck the selected items on their own machines, present exact operations and destinations for separate approval, then verify each result. Never infer permission to delete, transfer between machines or remove a worktree from an archive choice.

## Apply Across Agent Runtimes

Use the same safety, classification, and approval workflow in every supported host runtime and with the host's actual Git, hosting-platform, filesystem, process, and project-management tools. Do not depend on a product-specific invocation prefix; allow implicit activation from the description and accept host-supported explicit invocation forms. Resolve bundled helper scripts relative to the installed Skill directory rather than hardcoding host-specific installation paths, and honor the dual-track approval wait plus copyable receipt fallback across hosts with different background-process or command-timeout limits.
