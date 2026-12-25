# The Way of Roxi

`the-way-of-roxi` is a reusable skill repository for user-configured software delivery conventions.

## Quick Install

Install every skill for the 14 primary supported agents:

```bash
npx skills add roxi3906/the-way-of-roxi --skill '*' --agent codex claude-code cursor gemini-cli github-copilot opencode amp cline goose kiro-cli kimi-code-cli qwen-code roo windsurf --copy -y
```

`--copy` is intentional for the mixed shared and agent-native catalog roots. It ensures one multi-agent install populates every documented project directory.

List all skills in this repository:

```bash
npx skills add roxi3906/the-way-of-roxi --list
```

This repository uses a community-standard multi-skill layout:

```text
skills/<skill-name>/
  SKILL.md
  agents/openai.yaml
  references/
  scripts/
  assets/
```

All skills follow the open Agent Skills specification. The `skills` CLI maps the same canonical skills into the discovery location supported by the selected compatible agent, so this repository does not maintain vendor-specific copies.

It currently ships seven skills:

- `skills/auto-develop/`: Explicitly invoked autonomous delivery with project-management phase synchronization, implementation, deep review, recommended fixes, a draft PR, and a traceable decision tree.
- `skills/roxis-way/`: Reusable collaboration, implementation, testing, language, and delivery rules for any user.
- `skills/session-cleanup/`: Evidence-gated merged-delivery cleanup with remote and local branch deletion, document archiving, development-data review, risk-tagged plans, explicit approval, and read-back.
- `skills/os-isolate-dev/`: Project-gated (`open-science` only) environment isolation, launch scripts, explicit `隔离环境`/`隔离配置`/`隔离启动` setup, and first-turn post-landing manual-run handoff.
- `skills/tapd-sync/`: Session-aware TAPD work-item matching, binding, parent phase progress, selective child creation, and evidence-driven completion.
- `skills/tapd-summary/`: Explicitly invoked, read-only daily work and next-day plan summaries grouped by project.
- `skills/visual-companion/` (Visual Companion): Offers optional low-fidelity HTML, project-matched high-fidelity HTML, or mock-only UI/UX changes inside the real project after the normal response.

## Agent Compatibility

The locked `skills` CLI is exercised against a fresh temporary installation for every target below. Installation verifies that each registered skill is byte-for-byte identical to its canonical source.

| Agent | Project discovery root | Invocation behavior |
| --- | --- | --- |
| Codex | `.agents/skills` | `roxis-way`, `session-cleanup`, `tapd-sync`, `visual-companion`, and project-scoped `os-isolate-dev` may activate implicitly; use `$skill-name` to select explicitly |
| Claude Code | `.claude/skills` | May activate from the description; use `/skill-name` to select explicitly |
| Cursor | `.agents/skills` | May activate from the description; use `/skill-name` or name the skill explicitly |
| Gemini CLI | `.agents/skills` | Discovers relevant skills and may request activation confirmation; name the skill explicitly when needed |
| GitHub Copilot | `.agents/skills` | Loads relevant skills from the shared discovery root; use `/skill-name` or name it explicitly |
| OpenCode | `.agents/skills` | Loads relevant skills from the shared discovery root; use the OpenCode v2 `/skill-name` form or name it explicitly |
| Amp | `.agents/skills` | Loads matching skills on demand; use `/skill-name` explicitly when needed |
| Cline | `.agents/skills` | Uses enabled skill descriptions for matching; name the skill explicitly when needed |
| Goose | `.goose/skills` | Loads matching skills automatically; use `/skills skill-name` explicitly |
| Kiro CLI | `.kiro/skills` | Activates matching skills automatically; use `/skill-name` explicitly |
| Kimi Code CLI | `.agents/skills` | May activate from the description; use `/skill:skill-name` to select explicitly |
| Qwen Code | `.qwen/skills` | Invokes matching skills through the model; use `/skill-name` explicitly |
| Roo Code | `.roo/skills` | Loads matching skills on demand; name the skill explicitly when needed |
| Windsurf | `.windsurf/skills` | Activates matching skills from their descriptions; name the skill explicitly when needed |

Automatic selection is a model decision, so successful installation cannot guarantee implicit activation for every prompt. The descriptions intentionally front-load common English and Chinese trigger phrases. For deterministic use, explicitly say `Use the roxis-way skill ...`, `Use the tapd-sync skill ...`, or invoke the agent-specific command shown above. `auto-develop` and `tapd-summary` are deliberately explicit-only, so ordinary development, review, summary, or report requests do not activate them.

Invoke `auto-develop` through the host Skill picker or its tested explicit form:

- Codex: `$auto-develop`
- Amp, Claude Code, Cursor, GitHub Copilot, Kiro CLI, OpenCode, and Qwen Code: `/auto-develop`
- Goose: `/skills auto-develop`
- Kimi Code CLI: `/skill:auto-develop`
- Cline, Gemini CLI, Roo Code, and Windsurf: `Use the auto-develop skill for this request.`

The canonical Skill combines a portable `invocation/manual-only: "true"` metadata contract, the native `disable-model-invocation: true` frontmatter control, OpenCode's `opencode/autoinvoke: "false"`, Codex's `allow_implicit_invocation: false`, and an in-Skill invocation gate. Codex, OpenCode, Claude Code, and Kimi Code CLI enforce their native controls before loading the Skill. Other hosts rely on explicit invocation plus the portable runtime gate.

The explicit invocation activates `auto-develop` for the rest of that session. Every later message follows the Skill without repeating the invocation, including new repository deliveries requested after an earlier draft PR completes. The activation ends only with the session, never carries into a new session, and keeps each delivery limited to the task requested by its current user message.

For each delivery, `auto-develop` synchronizes preparation, technical research, solution design, implementation, verification, code review, and closeout through the user's configured project-management integration. The bound parent records the complete lifecycle. Every valuable intermediate outcome with a reviewable output and acceptance criterion is bound or created before work starts, including research reports, design decisions, verification results, and review remediation. Items receive progress, blocked/resumed updates, and legal evidence-based transitions throughout execution; routine operations share their existing item. Completed outcomes are restored without duplicates across continuations. TAPD is one supported integration; the workflow uses the user's configured platform and verifies every write.

## Repository Layout

```text
.
├── LICENSE
├── package.json
├── README.md
├── scripts
│   ├── lib
│   │   └── run-process.mjs
│   ├── verify-agent-installations.mjs
│   ├── verify-codex-triggers.mjs
│   └── verify.mjs
└── skills
    ├── auto-develop
    │   ├── SKILL.md
    │   ├── agents
    │   │   └── openai.yaml
    │   ├── assets
    │   │   ├── execution-report.css
    │   │   ├── live-report.js
    │   │   └── sticky-headings.js
    │   ├── references
    │   │   ├── execution-report.md
    │   │   └── html-report.md
    │   └── scripts
    │       ├── decision-ledger.mjs
    │       ├── render-execution-report.mjs
    │       └── serve-execution-report.mjs
    ├── os-isolate-dev
    │   ├── SKILL.md
    │   └── agents
    │       └── openai.yaml
    ├── roxis-way
    │   ├── SKILL.md
    │   └── agents
    │       └── openai.yaml
    ├── session-cleanup
    │   ├── SKILL.md
    │   ├── agents
    │   │   └── openai.yaml
    │   ├── assets
    │   │   ├── cleanup-approval.css
    │   │   ├── cleanup-approval.js
    │   │   └── live-approval.js
    │   ├── references
    │   │   ├── approval-web-service.md
    │   │   └── classification-and-schema.md
    │   └── scripts
    │       ├── render-cleanup-plan.mjs
    │       └── serve-cleanup-approval.mjs
    ├── tapd-sync
    │   ├── SKILL.md
    │   └── agents
    │       └── openai.yaml
    ├── tapd-summary
    │   ├── SKILL.md
    │   └── agents
    │       └── openai.yaml
    └── visual-companion
        ├── SKILL.md
        ├── agents
        │   └── openai.yaml
        └── references
            └── project-parasitism.md
```

## Install

Install one skill for selected agents:

```bash
npx skills add roxi3906/the-way-of-roxi --skill roxis-way --agent codex claude-code cursor gemini-cli github-copilot opencode amp cline goose kiro-cli kimi-code-cli qwen-code roo windsurf --copy -y
```

Replace `roxis-way` with `auto-develop`, `os-isolate-dev`, `session-cleanup`, `tapd-sync`, `tapd-summary`, or `visual-companion` as needed. Inspect all available skills with:

```bash
npx skills add roxi3906/the-way-of-roxi --list
```

## Included Skills

Use the short command for an interactive install: follow the prompts to confirm the target agents and choose project or global scope. Expand the alternative for a non-interactive install to all 14 supported agents.

### `auto-develop`

```bash
npx skills add roxi3906/the-way-of-roxi --skill auto-develop --copy
```

<details>
<summary>Install for all 14 supported agents</summary>

Keep only the agents you use after `--agent`:

```bash
npx skills add roxi3906/the-way-of-roxi --skill auto-develop --agent codex claude-code cursor gemini-cli github-copilot opencode amp cline goose kiro-cli kimi-code-cli qwen-code roo windsurf --copy -y
```

</details>

`auto-develop` performs an explicitly authorized autonomous delivery:

- Runs only when selected through the host's Skill UI, invocation syntax, or a direct instruction to use the Skill
- Stays active for every later message in the same session without repeated invocation
- Treats activation plus each current request as task-scoped authorization for a dedicated worktree, commits, branch push, and a draft PR
- Selects the first available source branch in `develop`, `dev/main`, `main`, `master` order and preserves it as the PR target
- Reuses configured workflows, task synchronization, and progress monitoring; a unique match at or above 90% can be bound automatically
- Makes recommended low-risk decisions while pausing only for indispensable user actions or material risk
- Deeply reviews the completed diff, fixes every actionable in-scope recommendation, revalidates, and re-reviews
- Stores every material decision in a fixed-shape object inside `{task-summary}-decision-tree.json`, then locates that object by its immutable ID for later updates
- Restores the durable ledger before acting in a resumed or context-restored session
- Serves a live HTML report through a task-owned mini Node service with start/status/stop commands, automatic JSON refresh, and an offline snapshot; includes repository/worktree/PR metadata, timestamped review findings and fixes, and a complete decision timeline with a clickable outline
- Keeps report presentation inputs separate from the unchanged version-1 decision ledger; links both the HTML and original private JSON in the delivery response
- Shows the parent task directly below the report summary and related child tasks below stage, review, and key decision headings; both task titles and explicitly labeled platform workflow statuses are clickable in live and offline reports, with honest missing-link reasons
- Reminds the user to use `session-cleanup` after merge; cleanup remains outside this Skill

### `roxis-way`

```bash
npx skills add roxi3906/the-way-of-roxi --skill roxis-way --copy
```

<details>
<summary>Install for all 14 supported agents</summary>

Keep only the agents you use after `--agent`:

```bash
npx skills add roxi3906/the-way-of-roxi --skill roxis-way --agent codex claude-code cursor gemini-cli github-copilot opencode amp cline goose kiro-cli kimi-code-cli qwen-code roo windsurf --copy -y
```

</details>

`roxis-way` defines defaults for:

- Intent-based activation from repository context, including implicit follow-ups and Chinese requests; an unrelated request inside a repository stays outside the workflow
- Separate routes for read-only answers, artifact changes, task continuation, and Git delivery, with merged-delivery cleanup delegated to `session-cleanup`
- Reuse of established workspace, validation, and action-specific authorization, including the scoped choices supplied by explicitly selected `auto-develop`
- Action checkpoints before writing, validating, Git operations, cleanup routing, and reporting; unrun checks remain unverified
- English skill source with replies, questions, progress updates, and reports in the user's preferred language
- Context-aware language selection for each output destination
- Planning artifact placement
- Conventional Commits for every newly created commit, including automatic merge/revert subjects
- English PR bodies for open-source targets and Simplified Chinese bodies for private targets, with explicit user and binding destination requirements taking precedence; classify the upstream target for fork contributions
- Git conventions and PR authorization
- Post-merge cleanup routing to `session-cleanup`, with bound project-management evidence preserved through `tapd-sync`
- Product language selection
- Frontend coding style
- Comment language
- Third-party package installation preference
- Delivery verification expectations

### `session-cleanup`

```bash
npx skills add roxi3906/the-way-of-roxi --skill session-cleanup --copy
```

<details>
<summary>Install for all 14 supported agents</summary>

Keep only the agents you use after `--agent`:

```bash
npx skills add roxi3906/the-way-of-roxi --skill session-cleanup --agent codex claude-code cursor gemini-cli github-copilot opencode amp cline goose kiro-cli kimi-code-cli qwen-code roo windsurf --copy -y
```

</details>

`session-cleanup` owns the complete merged-delivery cleanup lifecycle:

- Matches session-cleanup intent across English and Chinese (including `会话清理`, `PR 合并后清理`, `收尾清理`, and approval revision follow-ups), with explicit invocation available on every supported host
- Verifies the hosting platform's merged state, PR base and head identities, unchanged remote head, local ancestry, worktree cleanliness and occupancy, and delivery ownership before proposing mutations
- Classifies detected items by resource type into a validated JSON plan (`plan.json`) using default rules: archive non-reproducible assets (creative drafts, architecture designs, thinking notes, implementation plans, decision ledgers, and session records) to `<main-repo>/.ai/session-archive/<delivery-id>/`; delete reproducible artifacts (test data, test reports, mock data, acceptance reports/data, screenshots, caches, and temp logs); keep merged product files, unknown/user-owned data, `[BLOCKED]` items, and remote delegations by default
- Serves a zero-dependency Marrs Green approval web page (`serve-cleanup-approval.mjs`) grouped by cleanup action with distinct tinted surfaces and sticky shadow headings, where users review items, adjust supported cleanup actions via a two-click icon button group (instantly transferring confirmed items to their target group), and enter item-level or global feedback; any edit or comment switches the bottom CTA to **Adjust Plan** (`调整方案`) to send structured feedback back to the agent (via blocking `wait`, or replacing the bottom button in place with a copyable `decision.json` receipt when the waiter timed out) before final execution
- Traces past and nested delegations to other machines. The plan and final summary list each session link and absolute path separately by machine for manual archive selection. Offline entries retain their last-known details. General cleanup approval leaves these items untouched.
- Includes separate remote head-branch and local task-branch deletion entries whenever every safety check passes; never treats a merely closed PR as merged
- Blocks core Git, worktree, and document cleanup as a unit when any core gate fails; an unavailable bound work item does not block independently safe local cleanup
- Moves task-private documents and durable audit evidence into `.ai/session-archive/<delivery-id>/` under the main repository, verifying Git isolation and refusing overwrites
- Deletes only verified task-owned reproducible development data; preserves product documentation, unknown files, non-reproducible data, and binding evidence
- Marks every plan item with an action tag and `[LOW]`, `[MEDIUM]`, or `[HIGH]`, adding `[BLOCKED]` when a safety gate fails
- Lists exact commands and recovery notes, waits for explicit approval of the concrete plan (with full text-plan fallback when Node.js or browser preview is unavailable), revalidates state before mutation, and reads back every result
- Includes confirmed `tapd-sync` parent and child work items without discovering new bindings or executing unapproved transitions

### `tapd-sync`

```bash
npx skills add roxi3906/the-way-of-roxi --skill tapd-sync --copy
```

<details>
<summary>Install for all 14 supported agents</summary>

Keep only the agents you use after `--agent`:

```bash
npx skills add roxi3906/the-way-of-roxi --skill tapd-sync --agent codex claude-code cursor gemini-cli github-copilot opencode amp cline goose kiro-cli kimi-code-cli qwen-code roo windsurf --copy -y
```

</details>

`tapd-sync` coordinates TAPD tracking across a work session:

- Recognizes concrete analysis and feasibility questions (including `是否成立` and `是否可行`) across languages without TAPD keywords; continuations such as `继续` preserve the same delivery's state
- Excludes skill maintenance, quoted commands, translations, and requests delegated to `tapd-summary`; mentioning a work-item keyword alone does not start synchronization
- Answers explicit TAPD queries read-only without binding, consuming the first-work-request opportunity, or waking dormant synchronization
- Matches before a concrete analysis result and checks again before the first implementation action when unbound and not explicitly declined; `roxis-way` also calls this checkpoint so missed analysis activation does not silently skip execution entry
- Records actual analysis/execution notices separately from substantive replies; ignored notices are not refusals, repeated discussion/edits do not repeat reminders, and restored same-task context preserves notices and authorization
- Accepts a standalone lowercase `tpad` at the start or end of the human's message (for example, `按方案执行 tpad`) as authorization to bind a unique eligible open same-project match scoring at least 90, or create and bind when complete discovery finds none; multiple qualifying candidates or unresolved write fields require only the missing choice
- Excludes quoted/embedded marker examples and skill-maintenance discussion; explicit refusal wins, and authorization never transfers to an unrelated delivery
- Adapts by runtime capability to an installed TAPD skill, authenticated CLI, or environment configuration
- Ranks up to three matching open work items at session start
- Binds only after a specific user selection, boundary-marker authorization, or task-scoped workflow authorization, with verified read-back; later stages need no repeated marker
- Creates valuable follow-up work without repeated TAPD business confirmation while respecting host runtime permissions
- Records bound delivery phases on the parent through verified configured fields or activity entries, including ordered backfill after a late or restored binding
- Binds or creates children for every valuable planned or discovered stage outcome before work, then follows progress, blockers, resumption, and verified legal transitions; routine operations remain existing-item progress
- Completes code-bearing children only after acceptance and covering successful commits, and non-code phase children from durable accepted evidence without requiring a commit; restores completed same-delivery bindings without duplicate writes
- Allows a workflow-defined direct initial-to-terminal transition; completing the bound parent additionally requires scoped direct, whole-tree, reviewed-plan, or task-cleanup authorization from the user
- After binding, ends applicable final answers with links to the bound parent and relevant children
- Keeps one TAPD write owner across primary, forked, and compacted contexts
- Keeps the original task moving when TAPD is unavailable
- Includes the bound parent and task-scoped children, current states, legal terminal targets and read/write/read-back operations in the cleanup plan; marker authorization does not execute an unreviewed cleanup plan

These are agent workflow checks, not a host-enforced pre-tool hook. Automatic skill discovery and instruction following still depend on the runtime. `tpad` is an authorization convention interpreted by the skill, not a native command.

### `tapd-summary`

```bash
npx skills add roxi3906/the-way-of-roxi --skill tapd-summary --copy
```

<details>
<summary>Install for all 14 supported agents</summary>

Keep only the agents you use after `--agent`:

```bash
npx skills add roxi3906/the-way-of-roxi --skill tapd-summary --agent codex claude-code cursor gemini-cli github-copilot opencode amp cline goose kiro-cli kimi-code-cli qwen-code roo windsurf --copy -y
```

</details>

`tapd-summary` produces manual, read-only TAPD summaries:

- Runs only when explicitly invoked as `$tapd-summary` or selected by name
- Reads every configured workspace and relevant work-item model without mutating TAPD
- Separates TAPD workspace containers from project-name evidence
- Combines target-day current-user creation and verified completion events with current-user-owned nonterminal work from any creation date
- Carries current-user-owned nonterminal work into both the daily summary and live next-day plan while retaining unfinished target-day-created work
- Returns compact unordered lists grouped by project with title-only work items

### `visual-companion`

```bash
npx skills add roxi3906/the-way-of-roxi --skill visual-companion --copy
```

<details>
<summary>Install for all 14 supported agents</summary>

Keep only the agents you use after `--agent`:

```bash
npx skills add roxi3906/the-way-of-roxi --skill visual-companion --agent codex claude-code cursor gemini-cli github-copilot opencode amp cline goose kiro-cli kimi-code-cli qwen-code roo windsurf --copy -y
```

</details>

`visual-companion` (Visual Companion) adds optional visual assistance to requirements involving UI or UX changes:

- Keeps skill text in English while using the user's preferred language for communication, invitations, mode labels, and companion debug controls; accepts localized mode selections
- Handles the original request first, then localizes this invitation into the user's preferred language: Visual Companion design assistance is available for this requirement; choose low-fidelity, high-fidelity, or in-project preview and reply with your choice to begin.
- Starts only the selected mode; a direct request with a mode already selected needs no repeated invitation
- Assigns every change a unique, increasing number across all modes within the task; preserves numbers through revisions and mode switches, never reuses retired numbers, and accepts adjustment requests by number
- Uses simple HTML wireframes for `low-fidelity` to convey entry points and the rough flow
- Uses the project's actual design language for `high-fidelity` HTML
- Modifies actual project screens in `in-project preview`, with mock data and simulated logic scoped to a local preview
- Adds a floating toolbar with a complete change list, previous/next navigation, and the current item/total; marks visible changes with red frames and numbered top-left chips, with a switch to hide or restore all markers

## Maintainer Verification

Use Node.js 22.20.0 or newer, install the locked development dependencies, then run the full verification entrypoint:

```bash
npm install
npm run verify
```

`npm test` validates structured metadata, host invocation profiles, positive and negative trigger contracts, manual-only controls, per-agent installations for all 14 supported agents, and the combined `--copy` quick-install path across every documented catalog root. Installation verification parses each copied `auto-develop` bundle and requires the portable intent contract plus the `disable-model-invocation`, OpenCode, and Codex native controls to survive unchanged. `npm run verify:codex` additionally launches fresh, isolated, read-only Codex sessions for explicit and negative Auto Develop behavior, the repository workflow, TAPD Sync lifecycle, and explicit-only summary behavior. Single-turn cases remain ephemeral. The Auto Develop stateful case resumes one temporary session from a durable-ledger midpoint through a final report, a separate delivery, risk-gate pause and continuation, and an ordinary question; it then opens a fresh thread with an inherited parent summary and verifies that the earlier activation does not carry over. The TAPD Sync lifecycle case separately resumes one temporary session across the first match, a dormant reply, and candidate selection. Capable-adapter cases expose only a bundled read-only TAPD fixture and reject non-TAPD commands or write-like TAPD commands, while unavailable and negative cases reject all tool activity. The online smoke copies only the current `CODEX_HOME` authentication into an isolated temporary home, exposes no host credentials or live TAPD configuration to model tools, and fails clearly when Codex is not authenticated. Runtime activation behavior for other agents is documented from their product guidance; this repository verifies their locked CLI installation artifacts rather than launching authenticated sessions for every product.

Focused Roxi's Way behavior checks can be run with `npm run verify:codex -- --case roxis-way-readonly`, `--case roxis-way-authorized`, or `--case roxis-way-negative`. They cover an implicit Chinese code question, two turns sharing explicitly selected strategies, and an unrelated translation. The first two probes ask for decision records and check route, required user choices, and selected branch and verification state where applicable. Use `--case roxis-way-delivery` for PR body language selection (including fork targets, missing evidence, and explicit overrides) and commit-message acceptance. Use `--case roxis-way-concept-negative` and `--case roxis-way-quoted-negative` for general terminology questions and quoted invocations. The existing `roxis-way` cases continue to check missing-choice prompts. The `session-cleanup` cases check cleanup approval, workflow-derived work-item transitions and read-back failures; `--case session-cleanup-preflight` also covers normal and fork merges, closed-unmerged PRs, post-merge branch advancement, dirty worktrees, protected branches, unpushed local commits, archive collisions, and missing archive ignore rules, while `--case session-cleanup` checks risk-tagged remote and local branch deletion plus no-overwrite document archiving. These isolated probes do not assess prose quality, execute Git or publish PRs, or prove unrestricted conversation behavior, coactivation with `auto-develop`, or adherence on every host or prompt.

Focused outcome lifecycle probes run with `npm run verify:codex -- --case auto-develop-outcomes` and `--case tapd-sync-outcomes`. Each asks the consuming agent for decisions on planned research and verification, existing-item reuse, blocked/resumed work, code versus non-code completion, completed-outcome restoration, ambiguous workflows, and failed read-back. The generic probe uses a configured non-TAPD tracker. These isolated simulations perform no platform writes and do not establish live integration correctness.

`npm run verify:codex -- --case tapd-sync-task-entry` resumes six turns from analysis through discussion, implementation entry, `tpad` authorization, verification and cleanup planning. `--case tapd-sync-authorization` checks marker boundaries, the 90-point threshold, ambiguous/invalid candidates, refusal, restored notices, separate deliveries, partial-write recovery and cleanup approval. `--case tapd-sync-cleanup-scope` checks that approved cleanup cannot trigger unrelated phase updates or child creation in the final-answer gate. These are no-tool decision simulations: they validate consuming-agent decisions, not live TAPD writes. Local tests additionally verify that their assertions reject missed checkpoints and unauthorized actions.

## License

Apache-2.0
