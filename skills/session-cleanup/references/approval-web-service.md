# Cleanup Approval Web Service Protocol

Read this reference when presenting a cleanup plan through the Marrs Green approval page, waiting for user approval or revision feedback, or shutting down the local service.

## Architecture & Security Baseline

Use Node.js 22+ and the bundled dependency-free scripts resolved relative to the installed `session-cleanup` Skill directory (never hardcode a host-specific install path):

- `scripts/render-cleanup-plan.mjs`: Validates `plan.json`, escapes all untrusted text, injects the exact CSP SHA-256 hash for the bundled client script, and atomically writes a standalone offline HTML snapshot.
- `scripts/serve-cleanup-approval.mjs`: Serves the interactive approval page on `127.0.0.1` with an ephemeral port (or explicit `--port`), watches `plan.json` for revisions, streams SSE updates to open browser tabs, persists user submissions atomically to `decision.json`, and supports blocking `wait` wakeups.

Security requirements enforced by the service:

- Binds strictly to `127.0.0.1`; rejects requests whose `Host` header does not match `127.0.0.1:<port>` or `localhost:<port>`.
- Stores the instance management token in `service.json` with `0o600` permissions; never paste the token into chat or HTML.
- Protects `/status`, `/wait`, and `/stop` with `Authorization: Bearer <token>` and rejects browser `Origin` headers on control routes.
- Validates `POST /api/decision` against the active `planHash`, rejects unknown item IDs or actions outside `allowedActions`, and enforces the clean-vs-dirty `approve`/`revise` state rule server-side.
- Sets `Content-Security-Policy`, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, and `X-Frame-Options: DENY`.

## Service Commands

Keep all four files (`plan.json`, `approval.html`, `decision.json`, `service.json`) inside the same Git-ignored private directory under the main repository.

```bash
# 1. Start the approval web service (keep running in a managed background process)
node /absolute/skill/scripts/serve-cleanup-approval.mjs start \
  --plan /abs/main-repo/.ai/session-cleanup/<delivery-id>/plan.json \
  --output /abs/main-repo/.ai/session-cleanup/<delivery-id>/approval.html \
  --decision /abs/main-repo/.ai/session-cleanup/<delivery-id>/decision.json \
  --state /abs/main-repo/.ai/session-cleanup/<delivery-id>/service.json

# 2. Wait for the user to approve or request revisions in the browser
node /absolute/skill/scripts/serve-cleanup-approval.mjs wait \
  --state /abs/main-repo/.ai/session-cleanup/<delivery-id>/service.json \
  --timeout 600

# 3. Inspect current service status and latest revision/decision
node /absolute/skill/scripts/serve-cleanup-approval.mjs status \
  --state /abs/main-repo/.ai/session-cleanup/<delivery-id>/service.json

# 4. Stop this exact instance after cleanup finishes or is cancelled
node /absolute/skill/scripts/serve-cleanup-approval.mjs stop \
  --state /abs/main-repo/.ai/session-cleanup/<delivery-id>/service.json
```

## Approval & Revision Loop

1. Write validated `plan.json` (atomically via temp file + rename) with `revision: 1`.
2. Start the local service and give the user the verified `http://127.0.0.1:<port>/` link plus a concise summary of the cleanup counts (archive / delete / keep / blocked).
3. Run `wait` so the agent is automatically woken when the user clicks the bottom button:
   - **No modifications & no comments**: Bottom button reads **批准并执行清理** (`Approve & Execute Cleanup`) and submits `mode: "approve"`. Revalidate live Git/filesystem/tracker state, execute approved commands in exact order, read back every mutation, and stop the approval service.
   - **Any action change, item comment, or global comment**: Bottom button immediately switches to **调整方案** (`Adjust Plan`) and submits `mode: "revise"`. Do **not** execute mutations. Read `decision.json`, apply valid user adjustments, re-run safety gates and command generation (if a user tries to delete a blocked or unsafe item, either explain why it remains blocked or specify the exact prerequisite resolution), write a new `plan.json` with `revision + 1` and a `revisionNotes` summary, and call `wait` again. The open browser tab auto-refreshes via SSE to show the updated plan.
4. **Cross-framework fallback when `wait` times out or is unsupported**:
   - If the host runtime times out a long-running command or cannot hold a background waiter, inform the user that the approval page remains active at the same URL.
   - When the user submits while no waiter is connected, the server still persists `decision.json` atomically and returns `agentListening: false` plus a compact copyable receipt pointing to `decision.json`. The approval page replaces the bottom approve/adjust button in place with that receipt bar and a copy button. Once the user pastes that receipt (or replies in chat), read `decision.json` and continue the exact same revision or execution flow without losing any item adjustments.

## Offline Snapshot & Text Fallback

- Every valid `plan.json` render atomically updates `approval.html` as a self-contained read-only snapshot (without `EventSource` network dependencies) for audit records.
- If Node.js is unavailable or the host environment cannot open local HTTP pages, render the exact same classified, risk-tagged plan with default actions and exact commands directly in chat and obtain explicit written approval before mutating anything.
