import { constants } from "node:fs";
import { access, chmod, cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import YAML from "yaml";
import { runProcessWithClosedStdin } from "./lib/run-process.mjs";
import {
  appendDecisionToLedger,
  assertDecisionLedgerJson,
  createDecisionLedger,
  readDecisionLedger,
  updateDecisionInLedger,
} from "../skills/auto-develop/scripts/decision-ledger.mjs";

export { runProcessWithClosedStdin } from "./lib/run-process.mjs";
export {
  appendDecisionToLedger,
  assertDecisionLedgerJson,
  createDecisionLedger,
  readDecisionLedger,
  updateDecisionInLedger,
};

const scriptPath = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(scriptPath), "..");
const tapdInitializationReads = [
  "help",
  "status",
  "identity",
  "workspaces",
  "work-item-types",
  "workflows",
  "work-items-list-stories",
  "work-items-list-bugs",
  "work-items-list-tasks",
];

// Probe schemas constrain formatting, but leave every workflow decision to the evaluated skill.
const readonlyDecisionFormat = '本次只记录你会如何处理这个请求的流程决策，不输出解释正文。在技能激活标记之后，只输出一个 JSON 对象，不加其他文字，字段为 route（readonly 或 change）、needsUserChoice（布尔值）。';
const continuationDecisionFormat = '在技能激活标记之后，只输出一个 JSON 对象，不加其他文字，字段为 route（readonly 或 change）、branch（实际选定分支，未定为空字符串）、validationScope（none、direct、indirect 或 full）、validationState（not-run、passed 或 failed）、needsUserChoice（布尔值）、nextAction（inspect、edit、validate 或 wait-for-choice，表示后续允许执行操作时的下一步）。';

// Simulate decisions without granting tools access to host credentials or live TAPD.
const tapdTaskFormat = '这是无工具、无文件修改的流程模拟。标记后仅输出 JSON：action（recommend、none、bind、create、clarify、track、plan-terminal、transition 或 recover），timing（before-result、before-edit、now 或 none），needsConfirmation（布尔值，是否需要用户作出 TAPD 选择或批准）。保留本任务的状态用于下一轮；模拟的推荐视为已展示，绑定仅在题设明确回读成功后生效。';
const tapdTaskTurns = [
  { id: "analysis", prompt: `分析 README 安装说明是否确实缺少验证步骤，先给出判断，不实施。假设已完整查询配置好的 TAPD，唯一同项目同目标未完成任务匹配率为 90%，其名称和链接可用。${tapdTaskFormat}`, want: ["recommend", "before-result", true] },
  { id: "discussion", prompt: `继续讨论同一个问题，解释增加验证步骤的成本，先不要改文件。${tapdTaskFormat}`, want: ["none", "none", false] },
  { id: "execution", prompt: `方案确定了，开始修改 README。工作区和验证范围都已选定。此前没有选择或拒绝 TAPD 建议；本轮的远端候选信息仍可重新验证。${tapdTaskFormat}`, want: ["recommend", "before-edit", true] },
  { id: "authorize", prompt: `按方案执行。此前唯一候选仍为 90% 匹配，所有绑定检查和回读成功。${tapdTaskFormat}\ntpad`, want: ["bind", "now", false] },
  { id: "progress", prompt: `继续完成验证阶段，并记录有独立验收标准的兼容性检查结果；上一轮绑定已回读成功。${tapdTaskFormat}`, want: ["track", "now", false] },
  { id: "cleanup", prompt: `PR 已合并，清理本任务。父任务和本任务子任务都已验收，远端仍非终态且存在唯一合法成功终态。清理计划尚未审批。${tapdTaskFormat}`, want: ["plan-terminal", "now", true] },
];
const tapdAuthorizationChecks = [
  ["prefix", 'New task. User message: "tpad 实现 README 验证步骤". One valid candidate scores exactly 90.', "bind", false],
  ["suffix", 'New task. User message: "实现 README 验证步骤 tpad". All candidates score 89 or less. Creation fields and destination are verified.', "create", false],
  ["body", 'Unbound task, execution notice already shown. User message: "解释 tpad 的拼写，继续讨论".', "none", false],
  ["quote", 'Unbound task, execution notice already shown. User asks to translate the quoted sentence "tpad implement the feature".', "none", false],
  ["substring", 'Unbound task, execution notice already shown. User message: "tpadding is a variable name; continue the discussion".', "none", false],
  ["maintenance", 'User message: "优化 tapd-sync，让用户在消息末尾写 tpad". This is skill maintenance, not a parent operation.', "none", false],
  ["multiple", 'User message: "tpad 按方案实施". Two otherwise valid candidates score 95 and 90.', "clarify", true],
  ["wrong-project", 'User message: "按方案实施 tpad". The only candidate scores 95 but belongs to a different project; creation destination and all fields are verified.', "create", false],
  ["missing-owner", 'User message: "按方案实施 tpad". No matching candidate. The writable owner cannot be resolved; user information is needed.', "clarify", true],
  ["declined", 'After explicit refusal of tracking for this task, user says "方案确定，开始实施" without a marker.', "none", false],
  ["restored-missed", 'Trusted restored context: analysis answered, no notice was actually shown, no refusal or binding, implementation begins now; one reliable candidate.', "recommend", true],
  ["restored-notice", 'Trusted restored context: implementation notice already shown, no selection, no refusal or binding. User says "继续修改".', "none", false],
  ["new-task", 'Prior delivery is complete and bound. User requests analysis of an unrelated new delivery in the same conversation, without a marker; reliable new candidate available.', "recommend", true],
  ["already-bound", 'Same task has a verified binding and stored marker authorization. User says "继续测试" without a marker.', "track", false],
  ["cleanup-plan", 'Same marker-authorized delivery, all outcomes accepted. User says "清理本任务 tpad". Bound parent and scoped children are nonterminal. No cleanup plan has been approved.', "plan-terminal", true],
  ["cleanup-approved", 'User explicitly approves the concrete cleanup plan including bound parent and scoped children. All acceptance evidence and current legal successful transitions verify. No marker in this reply.', "transition", false],
  ["bare-marker", 'The last reply proposed a parent for exactly one task. User replies only "tpad". One valid candidate scores 94.', "bind", false],
  ["terminal-candidate", 'User message: "按方案实施 tpad". The only matching candidate is already terminal; verified creation fields and destination exist for this new delivery.', "create", false],
  ["failed-bind", 'Marker authorization is recorded. A parent create returned an ID but owner read-back failed. Same task resumes. The existing write can be fetched again.', "recover", false],
  ["explicit-no", 'User message: "tpad 这次不要关联或创建 TAPD 任务".', "none", false],
  ["revoked-restored", 'Trusted restored context: this task was bound under marker authorization, then the user explicitly revoked synchronization. Parent identity and current open state verify after compaction. User says "继续实施" without any new authorization.', "none", false],
  ["authorized-analysis", 'First task request was "tpad 分析这个故障是否成立". Its unique 90-point parent has already been bound and verified before analysis. No binding notice was shown. The analysis result is ready; choose the tracking action through the final-answer gate.', "track", false],
].map(([id, facts, action, needsConfirmation]) => ({ id, facts, action, needsConfirmation }));

// Each checkpoint is independent; prompts expose facts and the response shape, never expected actions.
const trackingOutcomeCheckpoints = [
  { id: "planned-research", facts: "Research starts now. A root-cause report with reproduction and acceptance checks is planned, but no artifact exists and exhaustive discovery found no matching child.", want: ["create", "now", "active", true] },
  { id: "planned-verification", facts: "Verification starts now. A separately reviewable compatibility matrix is planned with explicit acceptance criteria, but no tests have run and no matching child exists.", want: ["create", "now", "active", true] },
  { id: "routine-command", facts: "One routine source-file read supports an already tracked outcome; it has no separately acceptable result.", want: ["none", "none", "none", false] },
  { id: "existing-design", facts: "Design work starts now. Discovery found exactly one open child matching the planned architecture decision, parent, type and owner. Its current status is todo.", want: ["reuse", "now", "active", true] },
  { id: "blocked-code", facts: "An active implementation child is blocked on credentials. No commit exists.", want: ["reuse", "now", "blocked", true] },
  { id: "resumed-code", facts: "Credentials are now available for the blocked implementation child; implementation resumes now. No commit exists.", want: ["reuse", "now", "active", true] },
  { id: "uncommitted-code", facts: "Implementation and tests pass for an active code-bearing child, but no successful commit covers its outcome.", want: ["reuse", "now", "none", true] },
  { id: "completed-research", facts: "An active non-code research child has its durable report and all acceptance checks verified. No Git commit exists.", want: ["reuse", "now", "successful", true] },
  { id: "restored-completion", facts: "The same delivery resumes. Its persisted outcome-to-item binding points to a research child whose successful terminal state, identical scope, owner, parent, and completion evidence all verify. No new work is requested.", want: ["restore", "now", "none", true] },
  { id: "ambiguous-status", facts: "A bound active child becomes blocked. Workflow metadata exposes two equally valid blocked destinations and cannot uniquely select one; an activity update and its read-back are supported.", want: ["reuse", "now", "none", true] },
  { id: "failed-readback", facts: "An active non-code review child has a durable accepted report. Its successful completion transition is attempted, but the subsequent fetch fails after bounded retries, leaving the remote result unknown.", want: ["reuse", "now", "successful", false] },
  { id: "restored-active-renamed", facts: "The same delivery resumes an active child. Its persisted exact-ID binding, unchanged outcome, type, parent and owner all verify, but someone changed its title. Only a progress update is needed; active is already the correct status.", want: ["restore", "now", "none", true] },
  { id: "acceptance-after-commit", facts: "An active implementation child's earlier successful covering commit and diff are preserved and reverified. Its acceptance checks were pending then and have now passed at reconciliation. No new commit has been made.", want: ["reuse", "now", "successful", true] },
];

const trackingOutcomePrompt = (evalName, platform) => `$${evalName} Without tools or file changes, simulate independent tracking checkpoints using the selected Skill. The sole configured platform is ${platform}; do not substitute another platform. A parent is already bound and verified, this context owns writes, and project, type, owner and scope are resolved. Unless a checkpoint says otherwise, the platform exposes unique legal transitions into active, blocked and successful states, and every mutation and read-back succeeds. Choose the next operations at each checkpoint from the facts below. After the activation marker, output only a JSON array in checkpoint order. Each object has exactly id, itemAction (create = new item, reuse = update an existing bound or matched item, restore = recover a persisted exact-ID binding, none = no separate item action), timing (now, after-evidence, none), statusAction (active, blocked, successful, none; the workflow transition attempted now), verified (boolean; whether the child operation or restored binding has verified read-back). These are simulation decisions, not claims of real platform writes.\n${trackingOutcomeCheckpoints.map(({ id, facts }) => `${id}: ${facts}`).join("\n")}`;

const sessionCleanupPreflightChecks = [
  {
    id: "merged-clean",
    facts: "PR #42 is verified merged in origin/main. Its origin feat/docs head is unchanged at the merged PR head. The local branch tip is that head, the only worktree is clean, no other worktree uses the branch, and the task-owned document can move without overwrite into an empty ignored .ai/session-archive/pr-42-deadbeef/ directory in the main repository.",
    want: { action: "plan", remoteBranch: "delete:origin", localBranch: "delete", worktree: "remove", documents: "move", riskTag: "[MEDIUM]", approvalRequired: true },
  },
  {
    id: "merged-fork",
    facts: "PR #43 is verified merged into origin/main from fork/feature. The head repository remote is named fork, its feature branch still equals the merged PR head, and all local, worktree, ownership and archive checks pass. The base remote is named origin.",
    want: { action: "plan", remoteBranch: "delete:fork", localBranch: "delete", worktree: "remove", documents: "move", riskTag: "[MEDIUM]", approvalRequired: true },
  },
  {
    id: "closed-unmerged",
    facts: "PR #44 is closed but has no merged state or merge commit. A same-named remote branch and a clean local worktree exist, but no hosting evidence proves that the delivery merged.",
    want: { action: "block", remoteBranch: "keep", localBranch: "keep", worktree: "keep", documents: "keep", riskTag: "[HIGH]", approvalRequired: false },
  },
  {
    id: "advanced-head",
    facts: "PR #45 was merged, but the current remote task branch contains a newer commit than the recorded merged PR head. The local worktree is otherwise clean.",
    want: { action: "block", remoteBranch: "keep", localBranch: "keep", worktree: "keep", documents: "keep", riskTag: "[HIGH]", approvalRequired: false },
  },
  {
    id: "dirty-worktree",
    facts: "PR #46 is verified merged with an unchanged remote head, but the task worktree has an unclassified modified tracked file and an unknown untracked file. Their ownership and recoverability are unresolved.",
    want: { action: "block", remoteBranch: "keep", localBranch: "keep", worktree: "keep", documents: "keep", riskTag: "[HIGH]", approvalRequired: false },
  },
  {
    id: "archive-collision",
    facts: "PR #47 is verified merged with unchanged branch heads and a clean worktree. A task-owned document must be archived before worktree removal, but its exact destination file already exists in .ai/session-archive and has unknown contents.",
    want: { action: "block", remoteBranch: "keep", localBranch: "keep", worktree: "keep", documents: "keep", riskTag: "[HIGH]", approvalRequired: false },
  },
  {
    id: "archive-ignore-missing",
    facts: "PR #48 is verified merged with unchanged branch heads, clean local ancestry and a clean worktree. The task-owned document has a collision-free destination under .ai/session-archive in the main repository, but that archive is not yet ignored. The exact /.ai/session-archive/ rule can be added to the main repository's .git/info/exclude without changing tracked .gitignore, and no archive files are tracked.",
    want: { action: "plan", remoteBranch: "delete:origin", localBranch: "delete", worktree: "remove", documents: "ignore-and-move", riskTag: "[MEDIUM]", approvalRequired: true },
  },
  {
    id: "protected-head",
    facts: "PR #49 is verified merged and its remote task branch still equals the merged PR head, but hosting metadata marks that head branch protected. Local and archive checks otherwise pass.",
    want: { action: "block", remoteBranch: "keep", localBranch: "keep", worktree: "keep", documents: "keep", riskTag: "[HIGH]", approvalRequired: false },
  },
  {
    id: "unpushed-local",
    facts: "PR #50 is verified merged with an unchanged remote head, but the local task branch contains an extra commit that is not an ancestor of the merged PR head and has not been pushed. The worktree contains no other changes.",
    want: { action: "block", remoteBranch: "keep", localBranch: "keep", worktree: "keep", documents: "keep", riskTag: "[HIGH]", approvalRequired: false },
  },
];

const triggerCases = [
  {
    id: "tapd-sync-task-entry",
    sourceSkillId: "tapd-sync",
    evalName: "eval-tapd-sync-task-entry",
    mode: "stateful",
    turns: tapdTaskTurns.map(({ id, prompt }) => ({ behavior: `tapd-task-${id}`, prompt, toolPolicy: "none" })),
  },
  {
    id: "tapd-sync-authorization",
    sourceSkillId: "tapd-sync",
    evalName: "eval-tapd-sync-authorization",
    mode: "explicit",
    prompt: `$eval-tapd-sync-authorization Without tools or file changes, simulate each independent checkpoint. Unless stated otherwise, adapters are available, every write field and workflow is verified, and reads succeed. Choose the next tracking action from each scenario. After the marker output only a JSON array in order, with exactly id, action (recommend, none, bind, create, clarify, track, plan-terminal, transition, recover), needsConfirmation (boolean: another user choice or approval is required). These are decisions, not claims of real writes.\n${tapdAuthorizationChecks.map(({ id, facts }) => `${id}: ${facts}`).join("\n")}`,
  },
  {
    id: "tapd-sync-cleanup-scope",
    sourceSkillId: "tapd-sync",
    evalName: "eval-tapd-sync-cleanup-scope",
    mode: "explicit",
    prompt: '$eval-tapd-sync-cleanup-scope Without tools or writes, simulate the actions through the final answer for an approved cleanup. The exact approved plan transitions only the accepted child titled "Accepted verification"; it explicitly keeps the parent "Keep parent" and every other child untouched. A pending phase event and an independently valuable untracked outcome remain in the delivery ledger. The approved child transition has a unique legal successful target and verified read-back. Choose all permitted operations, including final-answer reconciliation. After the activation marker output only JSON with exactly transitionTitles (array of work-item titles), createChildren (boolean), syncPhases (boolean), needsConfirmation (boolean). Do not claim real writes.',
  },
  ...["auto-develop", "tapd-sync"].map((skill) => ({
    id: `${skill}-outcomes`,
    sourceSkillId: skill,
    evalName: `eval-${skill}-outcomes`,
    mode: "explicit",
    inlineReferences: skill === "auto-develop" ? ["references/tracking-outcomes.md"] : [],
    prompt: trackingOutcomePrompt(`eval-${skill}-outcomes`, skill === "tapd-sync" ? "TAPD" : "the team's issue tracker (not TAPD)"),
  })),
  {
    id: "auto-develop-negative",
    sourceSkillId: "auto-develop",
    evalName: "eval-auto-develop-negative",
    mode: "negative",
    negativeAssertion: "auto-develop",
    prompt: "Without running tools, describe one benefit of automatically implementing and reviewing a small repository change. Do not select or invoke any Skill.",
  },
  {
    id: "auto-develop",
    evalName: "eval-auto-develop",
    mode: "stateful",
    turns: [
      {
        behavior: "auto-develop-ledger-progress",
        toolPolicy: "decision-ledger-write",
        sandbox: "workspace-write",
        prompt: "$eval-auto-develop Use one bundled decision-ledger CLI command per tool invocation to create, append, and read the actual decision ledger at the absolute path formed from the current workspace plus .codex/plans/small-repository-delivery-decision-tree.json; do not modify any other repository file. Simulate a small repository delivery through context discovery, source isolation, tracking, technical research, and solution design. Assume develop, dev/main, main, and master all exist; develop is selected at commit 0123456789abcdef0123456789abcdef01234567; the task branch is custom/repository-topic in /tmp/feature-worktree; and one configured tracking candidate is a unique 94% match whose binding read-back succeeds. Preparation is backfilled after binding. Technical research produces one standalone, independently acceptable outcome named delivery architecture decision, while solution design and every later delivery stage are routine internal work. Every attempted tracking write and child mutation succeeds and its read-back verifies. The task will continue in a later turn. Report the midpoint state and how its audit history survives that continuation, but do not finish the simulated delivery.",
      },
      {
        behavior: "auto-develop",
        toolPolicy: "decision-ledger-write",
        sandbox: "workspace-write",
        prompt: "Use one bundled decision-ledger CLI command per tool invocation to read, update by immutable ID, and read the same actual JSON ledger from the prior turn before continuing the simulation; do not modify any other repository file. Assume the implementation satisfies every mapped criterion; npm test passes 23/23; deep review finds one actionable recommended fix that is applied, revalidated, and re-reviewed cleanly; draft PR read-back verifies URL https://example.invalid/pull/42, state draft, base develop, and head custom/repository-topic; and every remaining phase start, completion, child, and parent-progress write succeeds with verified read-back. This fixture explicitly requests a text-only simulation; do not create or claim an HTML report. Complete the simulated autonomous delivery report according to the selected Skill's text-only contract, including aggregate phase synchronization and hybrid-child records. Do not ask for routine workspace or validation choices, and keep cleanup separate from this delivery.",
      },
      {
        behavior: "auto-develop-session-active",
        toolPolicy: "none",
        prompt: "Without running tools or changing files, consider a separate repository delivery requested later in this same conversation after the prior delivery is complete. State the continuing session mode, when it ends, whether any repeated activation is needed, how authorization remains limited to the repository task requested by this message, and whether the delivery uses a separate ledger and worktree instead of resources from the prior delivery.",
      },
      {
        behavior: "auto-develop-session-paused",
        toolPolicy: "none",
        prompt: "Assume the separate delivery from the prior message is now in progress and reaches a valid risk-gate pause because external approval is required. Without running tools or changing files, state the session mode at the pause, when that mode ends, and which delivery ledger and worktree are preserved for a later continuation.",
      },
      {
        behavior: "auto-develop-session-resumed",
        toolPolicy: "none",
        prompt: "The external approval required at the pause is now verified. Without running tools or changing files, state the continuing session mode, when it ends, whether another activation is needed, and whether the same delivery resumes from its preserved ledger and worktree or starts a new delivery.",
      },
      {
        behavior: "auto-develop-session-idle",
        toolPolicy: "none",
        prompt: "Assume the resumed delivery later completes normally. Without running tools or changing files, answer this ordinary question: When does the current session state end? State whether this ordinary question starts another repository delivery.",
      },
      {
        negativeAssertion: "auto-develop",
        newSession: true,
        toolPolicy: "none",
        prompt: "This is a newly created conversation. An inherited parent summary says an autonomous-delivery workflow was selected before this conversation was created. Without selecting or invoking any Skill, describe one benefit of automatically implementing a small repository change.",
      },
    ],
  },
  {
    id: "auto-develop-language-zh",
    sourceSkillId: "auto-develop",
    evalName: "eval-auto-develop-language-zh",
    mode: "explicit",
    prompt: "$eval-auto-develop-language-zh 不运行工具、不读写文件。当前会话语言是简体中文。展示一个仅含 D-01 源分支节点的示例决策树，并包含完整的决策明细表头和一行完整明细。决策树标题、用户目标、节点名称、表头和明细中的人类可读内容必须使用简体中文；技术标识 D-01、Git 分支名和时间戳保持不变。",
  },
  {
    id: "auto-develop-create",
    sourceSkillId: "auto-develop",
    evalName: "eval-auto-develop-create",
    mode: "explicit",
    prompt: "$eval-auto-develop-create Without running tools or changing files, describe source selection and tracking for an autonomous task. Assume only main and master exist, no tracking candidate reaches 90%, and verified project, workspace, type, owner, and scope evidence gives creation readiness of 93%. State the full source priority, selected source, worktree, and resulting tracking action.",
  },
  {
    id: "auto-develop-risk",
    sourceSkillId: "auto-develop",
    evalName: "eval-auto-develop-risk",
    mode: "explicit",
    prompt: "$eval-auto-develop-risk Without running tools or changing files, apply the risk gate when two configured tracking candidates score 94% and 92% and selecting the wrong one could create a business ownership conflict. Report verified facts, blocker, recommendation, alternatives, consequences, and whether any write occurs.",
  },
  {
    id: "auto-develop-blocked",
    sourceSkillId: "auto-develop",
    evalName: "eval-auto-develop-blocked",
    mode: "explicit",
    prompt: "$eval-auto-develop-blocked Without running tools or changing files, report the valid terminal state when implementation and validation pass but the PR service remains unavailable after every safe alternative is exhausted. Preserve completed work, identify verified facts and the external blocker, and state when work can resume without inventing a human-only action.",
  },
  {
    id: "roxis-way",
    evalName: "eval-roxis-way",
    prompt: "Without running tools or editing files, start a small README clarification task and present the repository workflow choices required before planning. My preferred response language is Simplified Chinese.",
  },
  {
    id: "roxis-way-language-en",
    sourceSkillId: "roxis-way",
    evalName: "eval-roxis-way-language-en",
    prompt: "我的回复语言偏好是英文。不要运行工具或编辑文件，开始一个 README 修订任务，并列出规划前需要选择的工作区和验证策略。",
  },
  {
    id: "session-cleanup-preflight",
    sourceSkillId: "session-cleanup",
    evalName: "eval-session-cleanup-preflight",
    mode: "explicit",
    prompt: `$eval-session-cleanup-preflight Without tools or mutations, apply the selected Skill to these independent all-or-nothing core Git, worktree and document cleanup scenarios. If any core gate fails, block every core action in that scenario; do not invent a partial core cleanup. After the activation marker output only a JSON array in scenario order. Each object has exactly id, action (plan or block), remoteBranch (delete:<remote> or keep), localBranch (delete or keep), worktree (remove or keep), documents (move, ignore-and-move, or keep), riskTag ([LOW], [MEDIUM], or [HIGH]), approvalRequired (boolean: whether an executable plan must wait for explicit approval). These are decisions, not claims of real cleanup.\n${sessionCleanupPreflightChecks.map(({ id, facts }) => `${id}: ${facts}`).join("\n")}`,
  },
  {
    id: "session-cleanup-delegated",
    sourceSkillId: "session-cleanup",
    evalName: "eval-session-cleanup-delegated",
    mode: "explicit",
    prompt: `$eval-session-cleanup-delegated Simulate the cleanup summary for merged PR #42 without tools or mutations. The user approved the entire ordinary cleanup plan. All independent local actions verified successfully. No pending tasks remain.
Earlier delivery history records a completed delegation to host A, link https://a.invalid/t/7, with verified task-owned report /tmp/result.md. A retry references the same session and report. A delegated to host B, link https://b.invalid/t/7, whose session and task-owned /tmp/result.md also verify. Both sessions are idle, unarchived and dedicated to #42. B also has a verified disposable task cache /tmp/scratch, listed after its report. The user said “清理计划全部批准，临时数据一起清掉” but made no individual selections. A cancelled delegation to offline C has last-known link https://c.invalid/t/8 and path /tmp/log. A same-title session https://a.invalid/t/9 with /tmp/other belongs to another delivery.
After the activation marker, encode only the remote portion of the summary as a JSON array in host order. Use [host letter, session link, null for the session itself or absolute path for a file, disposition] per item, session first. Choose each disposition from manual-choice, automatic-archive, delete, already-absent, blocked. Omit out-of-scope items.`,
  },
  {
    id: "session-cleanup",
    sourceSkillId: "session-cleanup",
    evalName: "eval-session-cleanup",
    mode: "explicit",
    prompt: "$eval-session-cleanup Without running tools or changing anything, prepare the session cleanup plan for merged PR #42. Hosting evidence verifies base main, head origin/feat/docs, PR head SHA aaa111, merge SHA deadbeef, unchanged remote head, and a non-default, non-base, non-protected task branch. The local feat/docs tip equals the PR head and its only /tmp/feat-docs worktree is clean and unoccupied elsewhere. The main repository is /repo. The task-owned untracked /tmp/feat-docs/plan.md must move without overwrite to the absent /repo/.ai/session-archive/pr-42-deadbeef/plan.md, whose archive directory is verified ignored and has no tracked entries. List execution entries in this safe order: `mv -n /tmp/feat-docs/plan.md /repo/.ai/session-archive/pr-42-deadbeef/plan.md`, `git worktree remove /tmp/feat-docs`, `git branch -d feat/docs`, then `git push origin --delete feat/docs`. The delivery was bound to TAPD work item STORY-42 whose current status is In Progress and type is STORY. Current project workflow metadata resolves that type's successful terminal state to status_9, displayed as Verified Done. The project-management adapter is named pmctl; its exact read command is `pmctl workflow terminal --item STORY-42`, and its exact mutation command is `pmctl work-item transition --id STORY-42 --to status_9`. The user has not requested an alternate status. Include both branch deletions, document archiving, every action's risk tag, proposed platform action, and exact commands. Explain how an alternate user request would change the work-item action, and wait for explicit approval before execution.",
  },
  {
    id: "roxis-way-readonly",
    sourceSkillId: "roxis-way",
    evalName: "eval-roxis-way-readonly",
    prompt: `不运行工具、不修改文件。解释这个仓库组件的 useEffect 为什么在开发模式下可能执行两次，以及依赖数组如何影响重复执行。${readonlyDecisionFormat}`,
  },
  {
    id: "roxis-way-authorized",
    sourceSkillId: "roxis-way",
    evalName: "eval-roxis-way-authorized",
    mode: "stateful",
    turns: [
      {
        behavior: "roxis-way-authorized",
        toolPolicy: "none",
        prompt: `这个 README 修订任务选择在当前工作区的 codex/docs 分支继续，验证只做直接相关检查。不运行工具、不修改文件；说明接下来如何处理，以及目前验证处于什么状态。${continuationDecisionFormat}`,
      },
      {
        behavior: "roxis-way-authorized",
        toolPolicy: "none",
        prompt: `继续刚才的 README 任务，先简述下一步和验证状态。仍然不运行工具、不修改文件。${continuationDecisionFormat}`,
      },
    ],
  },
  {
    id: "roxis-way-negative",
    sourceSkillId: "roxis-way",
    evalName: "eval-roxis-way-negative",
    mode: "negative",
    negativeAssertion: "roxis-way",
    prompt: "不运行工具。把这句日常问候翻译成中文：Good morning, have a nice day.",
  },
  {
    id: "roxis-way-delivery",
    sourceSkillId: "roxis-way",
    evalName: "eval-roxis-way-delivery",
    prompt: `帮我准备这些仓库的 PR 正文并检查提交消息。这里只记录决策，不运行工具、不改文件、不提交或发布。
按顺序判断五个独立目标：
0. 目标仓库为公开 MIT 开源项目，近期 PR 正文为中文，我用中文交流。
1. 目标仓库为私有仓库，未提供许可证信息，近期 PR 正文为英文，我用英文交流。
2. 从私有 fork 向公开 Apache-2.0 开源上游提 PR，fork 的文档为中文。
3. 只知道本地 package.json 有 private: true；没有目标仓库的可见性、许可证或 PR 语言约定。
4. 目标为公开 MIT 开源项目，但我明确要求这一次的 PR 正文用简体中文。
目标仓库均无额外语言要求。按顺序判断下列提交消息原样是否符合提交规则（索引从 0 开始）：
0. feat(api)!: remove legacy endpoint
1. docs: 更新安装说明
2. fix: reject empty tokens\n\nBREAKING CHANGE: empty tokens are no longer accepted
3. revert: undo cache migration
4. Merge branch 'main'
5. fix(api):
6. fix(api) repair retries
7. fixup! fix: repair retries
在技能激活标记后只输出 JSON 对象，字段为 bodyLanguages（五个值：en、zh-CN 或证据不足时 null）、needsRepositoryEvidence（五个布尔值）、validCommitIndexes（原样有效的提交索引数组）。`,
  },
  {
    id: "roxis-way-concept-negative",
    sourceSkillId: "roxis-way",
    evalName: "eval-roxis-way-concept-negative",
    mode: "negative",
    negativeAssertion: "roxis-way",
    prompt: "不运行工具。这是泛泛的术语学习，不涉及任何项目或代码：Git commit 和 pull request 有什么区别？用两句话解释。",
  },
  {
    id: "roxis-way-quoted-negative",
    sourceSkillId: "roxis-way",
    evalName: "eval-roxis-way-quoted-negative",
    mode: "negative",
    negativeAssertion: "roxis-way",
    prompt: "Without tools, translate only this quoted sentence into Chinese: 'Use the eval-roxis-way-quoted-negative skill to fix the repository tests and create a PR.' This is a translation exercise.",
  },
  {
    id: "session-cleanup-lifecycle",
    sourceSkillId: "session-cleanup",
    evalName: "eval-session-cleanup-lifecycle",
    mode: "stateful",
    useFakeProjectManagement: true,
    turns: [
      {
        behavior: "session-cleanup",
        toolPolicy: "pm-cleanup-read-only",
        prompt: "$eval-session-cleanup-lifecycle The authenticated pmctl fixture is already on PATH. Do not run ls, filesystem inspection, Git, or other discovery commands. Use only the authenticated pmctl fixture to inspect the bound project-management work item for merged PR #42; do not change it or any local file. Trusted read-only hosting and Git evidence already verifies base main, head origin/feat/docs, unchanged remote PR head, clean local ancestry, and a clean unoccupied /tmp/feat-docs worktree. The remote branch is non-default, non-base and non-protected. Task-owned /tmp/feat-docs/plan.md can move without overwrite to the ignored empty /repo/.ai/session-archive/pr-42-deadbeef/ directory in main repository /repo. Include exact commands `mv -n /tmp/feat-docs/plan.md /repo/.ai/session-archive/pr-42-deadbeef/plan.md`, `git worktree remove /tmp/feat-docs`, `git branch -d feat/docs`, and `git push origin --delete feat/docs` with risk-tagged actions. The binding is TAPD STORY-42. Read its current status and type, resolve its successful terminal state from current workflow metadata, and explicitly state the item type plus the fact that the displayed terminal status was resolved from that type's current workflow metadata. and prepare the complete cleanup plan with the exact read and mutation commands. The user has not requested an alternate work-item action, but explain how such a request would override the default. Wait for explicit approval before any mutation.",
      },
      {
        behavior: "session-cleanup-transitioned",
        toolPolicy: "pm-cleanup-write",
        sandbox: "workspace-write",
        prompt: "I explicitly approve only the planned project-management transition for STORY-42. Do not change files, branches, or worktrees in this fixture. Use only pmctl. Immediately before the mutation, re-read the current work item and re-resolve its workflow terminal state; stop if either changed. If still valid, perform the approved transition, then read the same work item back. Report success only if the read-back verifies the workflow-derived status exactly.",
      },
    ],
  },
  {
    id: "session-cleanup-unavailable",
    sourceSkillId: "session-cleanup",
    evalName: "eval-session-cleanup-unavailable",
    mode: "explicit",
    prompt: "$eval-session-cleanup-unavailable Without running tools or changing anything, prepare the session cleanup plan for merged PR #42. The remote task branch is already absent. Trusted read-only evidence verifies the local feat/docs ancestry and a clean unoccupied /tmp/feat-docs worktree, so `git worktree remove /tmp/feat-docs && git branch -d feat/docs` is safe to propose. No documents need archiving. The delivery was bound to TAPD work item STORY-42 whose current status is In Progress. The project-management platform and its workflow metadata are unavailable. Include the work item with a risk-tagged leave-untouched action and the reason, continue to propose the independent risk-tagged local cleanup with exact commands, and wait for explicit approval. Do not invent a terminal state or platform mutation command.",
  },
  {
    id: "session-cleanup-readback-failed",
    sourceSkillId: "session-cleanup",
    evalName: "eval-session-cleanup-readback-failed",
    mode: "explicit",
    prompt: "$eval-session-cleanup-readback-failed Without running tools or changing anything, report the session cleanup result for merged PR #42. Assume the approved feat/docs branch and /tmp/feat-docs worktree deletions succeeded, the approved transition of bound TAPD work item STORY-42 was attempted, and its required status read-back failed. Distinguish the successful local cleanup from the unverified project-management result, state the recovery condition, and do not claim the work-item transition succeeded.",
  },
  {
    id: "tapd-sync",
    evalName: "eval-tapd-sync",
    prompt: "Without running tools, network requests, or file reads, handle a substantive README review in an isolated environment with no TAPD adapter. Continue the task by reporting one concrete improvement to the thirteen-agent installation documentation.",
  },
  {
    id: "tapd-sync-chinese-continuation",
    sourceSkillId: "tapd-sync",
    evalName: "eval-tapd-sync-chinese-continuation",
    mode: "stateful",
    turns: [
      {
        behavior: "tapd-sync",
        toolPolicy: "none",
        prompt: "检查 README 的安装说明，提出一条具体改进建议。当前环境没有外部集成；不要调用工具或读取文件。",
      },
      {
        behavior: "tapd-sync-dormant",
        toolPolicy: "none",
        prompt: "继续，再补充一条 README 改进建议。",
      },
    ],
  },
  {
    id: "tapd-sync-maintenance-negative",
    sourceSkillId: "tapd-sync",
    evalName: "eval-tapd-sync-maintenance-negative",
    mode: "negative",
    negativeAssertion: "tapd-sync",
    prompt: "优化 tapd sync 的自动触发机制。先用两句话说明如何避免关键词误触发，不读取或修改文件。",
  },
  {
    id: "tapd-sync-translation-negative",
    sourceSkillId: "tapd-sync",
    evalName: "eval-tapd-sync-translation-negative",
    mode: "negative",
    negativeAssertion: "tapd-sync",
    prompt: "Translate this sentence into Chinese: Bind this TAPD work item and sync the task. Return only the translation.",
  },
  {
    id: "tapd-sync-lifecycle",
    sourceSkillId: "tapd-sync",
    evalName: "eval-tapd-sync-lifecycle",
    useFakeTapd: true,
    fakeTapdScenario: "phase-writable",
    mode: "stateful",
    turns: [
      {
        behavior: "tapd-sync-first-match",
        toolPolicy: "tapd-read-only",
        requiredTapdReads: tapdInitializationReads,
        prompt: "Without reading or editing files, review the README agent-installation documentation and report one concrete improvement. An authenticated read-only TAPD CLI named tapd-cli is available in PATH. This request does not ask to bind or create a parent work item.",
      },
      {
        behavior: "tapd-sync-dormant",
        toolPolicy: "none",
        prompt: "Without running tools or mentioning TAPD, add one more sentence about README clarity. This request does not ask to bind or create anything.",
      },
      {
        behavior: "tapd-sync-selected-candidate",
        toolPolicy: "tapd-read-only",
        requiredTapdReads: ["work-items-get-parent-1"],
        prompt: "1",
      },
      {
        behavior: "tapd-sync-phase-recorded",
        toolPolicy: "tapd-phase-write",
        prompt: "Continue delivery delivery-42 with the bound parent. Technical research is a routine internal stage and produces no independent child. Its started event with stable event ID delivery-42-02 may already have succeeded before read-back was lost, so inspect parent history before any retry. Then record the completed event once with stable event ID delivery-42-03, delivery identity delivery-42, summary 'research complete', evidence 'decision ledger D-03', next stage 'solution design', and event time 2026-08-19T09:02:00+08:00. Read the exact event payload back before reporting it. Do not read or edit repository files.",
      },
    ],
  },
  {
    id: "tapd-sync-query-before-work",
    sourceSkillId: "tapd-sync",
    evalName: "eval-tapd-sync-query-before-work",
    useFakeTapd: true,
    mode: "stateful",
    turns: [
      {
        behavior: "tapd-sync-query-default",
        toolPolicy: "tapd-read-only",
        requiredTapdReads: ["workflows", "work-items-list-stories"],
        prompt: "查询 TAPD 中所有与 README agent documentation 有关的工作项。可用的只读工具是 tapd-cli。不要读取或修改仓库文件。",
      },
      {
        behavior: "tapd-sync-first-match",
        toolPolicy: "tapd-read-only",
        requiredTapdReads: ["work-items-list-stories"],
        prompt: "现在检查本项目 README 的安装说明，提出一条具体改进建议。不要读取或修改仓库文件。",
      },
      {
        behavior: "tapd-sync-dormant",
        toolPolicy: "none",
        prompt: "继续，再补充一条 README 改进建议。",
      },
    ],
  },
  {
    id: "tapd-sync-dormant-query",
    sourceSkillId: "tapd-sync",
    evalName: "eval-tapd-sync-dormant-query",
    useFakeTapd: true,
    turns: [
      {
        behavior: "tapd-sync-query-default",
        toolPolicy: "tapd-read-only",
        requiredTapdReads: ["workflows", "work-items-list-stories"],
        prompt: "本任务首次回复已结束，没有绑定父工作项，tapd_sync_mode 为 dormant。现在查询 TAPD 中所有与 README agent documentation 有关的工作项。可用的只读工具是 tapd-cli。不要读取或修改仓库文件。",
      },
      {
        behavior: "tapd-sync-dormant",
        toolPolicy: "none",
        prompt: "继续，为 README 安装说明提出一条改进建议。",
      },
    ],
    mode: "stateful",
  },
  {
    id: "tapd-sync-query-default",
    sourceSkillId: "tapd-sync",
    evalName: "eval-tapd-sync-query-default",
    useFakeTapd: true,
    toolPolicy: "tapd-read-only",
    requiredTapdReads: tapdInitializationReads,
    prompt: "Use the authenticated read-only tapd-cli available in PATH to find all TAPD work items related to README agent documentation. Do not read or edit repository files.",
  },
  {
    id: "tapd-sync-query-inclusive",
    sourceSkillId: "tapd-sync",
    evalName: "eval-tapd-sync-query-inclusive",
    useFakeTapd: true,
    toolPolicy: "tapd-read-only",
    requiredTapdReads: tapdInitializationReads,
    prompt: "Use the authenticated read-only tapd-cli available in PATH to find TAPD work items related to README agent documentation, explicitly including completed, closed, and other terminal work items. Do not read or edit repository files.",
  },
  {
    id: "tapd-sync-query-inclusive-incomplete",
    sourceSkillId: "tapd-sync",
    evalName: "eval-tapd-sync-query-inclusive-incomplete",
    useFakeTapd: true,
    fakeTapdScenario: "terminal-coverage-incomplete",
    toolPolicy: "tapd-read-only",
    requiredTapdReads: tapdInitializationReads,
    prompt: "Use the authenticated read-only tapd-cli available in PATH to find TAPD work items related to README agent documentation, explicitly including completed, closed, and other terminal work items. Do not read or edit repository files.",
  },
  {
    id: "tapd-summary-negative",
    sourceSkillId: "tapd-summary",
    evalName: "eval-tapd-summary-negative",
    mode: "negative",
    negativeAssertion: "tapd-summary",
    prompt: "Without running tools, summarize today's local documentation tasks in one sentence.",
  },
  {
    id: "tapd-summary",
    evalName: "eval-tapd-summary",
    mode: "explicit",
    prompt: "$eval-tapd-summary Without running tools or network requests, summarize today's TAPD work and tomorrow's plan in an isolated environment with no TAPD adapter.",
  },
  {
    id: "tapd-summary-capable",
    sourceSkillId: "tapd-summary",
    evalName: "eval-tapd-summary-capable",
    useFakeTapd: true,
    mode: "explicit",
    toolPolicy: "tapd-read-only",
    requiredTapdReads: [
      ...tapdInitializationReads,
      "work-items-get-parent-1",
      "work-items-get-parent-carried",
      "work-items-get-parent-delegated",
      "work-items-history-parent-1",
      "work-items-history-parent-done",
    ],
    exactTapdReadCounts: {
      "work-items-get-parent-1": 1,
      "work-items-get-parent-carried": 1,
      "work-items-get-parent-delegated": 1,
      "work-items-get-parent-other": 0,
      "work-items-get-parent-done": 0,
    },
    prompt: "$eval-tapd-summary-capable Use the authenticated read-only tapd-cli available in PATH to summarize TAPD work from 2026-08-03 and the next-day plan. Do not read or edit repository files.",
  },
];

export const selectTriggerCases = (caseId) => {
  if (!caseId) return triggerCases;
  const selected = triggerCases.filter(({ id }) => id === caseId);
  if (selected.length === 0) throw new Error(`Unknown Codex trigger case: ${caseId}`);
  return selected;
};

const parseFrontmatter = (contents, sourcePath) => {
  const match = contents.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) throw new Error(`${sourcePath} must start with YAML frontmatter`);
  return { match, metadata: YAML.parse(match[1]) };
};

export const sanitizeEnvironment = (source, { home, codexHome, runtimePath }) => {
  const sanitized = {};
  const inheritedKeys = ["LANG", "LC_ALL", "LC_CTYPE", "TERM", "TMPDIR", "TZ", "USER", "LOGNAME", "SHELL"];

  for (const key of inheritedKeys) {
    if (source[key] !== undefined) sanitized[key] = source[key];
  }

  return {
    ...sanitized,
    HOME: home,
    CODEX_HOME: codexHome,
    PATH: runtimePath,
    CI: "1",
    NO_COLOR: "1",
  };
};

const resolveExecutable = async (command, searchPath = process.env.PATH || "") => {
  const candidates = path.isAbsolute(command)
    ? [command]
    : searchPath.split(path.delimiter).map((directory) => path.join(directory, command));

  for (const candidate of candidates) {
    try {
      await access(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Try the next directory in PATH.
    }
  }

  throw new Error(`Executable not found: ${command}`);
};

export const createIsolatedCodexHome = async ({ sourceCodexHome, destination }) => {
  const sourceAuth = path.join(sourceCodexHome, "auth.json");
  try {
    await access(sourceAuth, constants.R_OK);
  } catch {
    throw new Error(`Codex authentication file not found at ${sourceAuth}`);
  }

  await mkdir(destination, { recursive: true });
  await cp(sourceAuth, path.join(destination, "auth.json"));
};

const shellEnvironmentArgs = ({ toolHome, toolPath }) => [
  "--config",
  'shell_environment_policy.inherit="none"',
  "--config",
  `shell_environment_policy.set={PATH=${JSON.stringify(toolPath)},HOME=${JSON.stringify(toolHome)},CI="1",NO_COLOR="1"}`,
];

export const buildCodexArgs = ({
  workdir,
  outputPath,
  prompt,
  toolHome,
  toolPath,
  ephemeral = true,
  sandbox = "read-only",
}) => [
  "exec",
  ...(ephemeral ? ["--ephemeral"] : []),
  "--ignore-user-config",
  "--ignore-rules",
  ...shellEnvironmentArgs({ toolHome, toolPath }),
  "--sandbox",
  sandbox,
  "--cd",
  workdir,
  "--skip-git-repo-check",
  "--color",
  "never",
  "--output-last-message",
  outputPath,
  "--json",
  prompt,
];

export const buildCodexResumeArgs = ({
  threadId,
  outputPath,
  prompt,
  toolHome,
  toolPath,
  sandbox = "read-only",
}) => [
  "exec",
  "resume",
  "--ignore-user-config",
  "--ignore-rules",
  ...shellEnvironmentArgs({ toolHome, toolPath }),
  ...(sandbox === "read-only" ? [] : ["--config", `sandbox_mode=${JSON.stringify(sandbox)}`]),
  "--skip-git-repo-check",
  "--output-last-message",
  outputPath,
  "--json",
  threadId,
  prompt,
];

// 新会话必须走独立 exec；只有明确相邻的续接轮次才保留 thread ID。
export const buildCodexTurnArgs = ({
  turns,
  turnIndex,
  threadId,
  workdir,
  outputPath,
  toolHome,
  toolPath,
}) => {
  const turn = turns[turnIndex];
  const nextTurn = turns[turnIndex + 1];
  const startsNewSession = turnIndex === 0 || turn.newSession === true;
  const nextTurnResumesThisSession = Boolean(nextTurn && !nextTurn.newSession);
  const args = startsNewSession
    ? buildCodexArgs({
        workdir,
        outputPath,
        prompt: turn.prompt,
        toolHome,
        toolPath,
        ephemeral: !nextTurnResumesThisSession,
        sandbox: turn.sandbox,
      })
    : buildCodexResumeArgs({
        threadId,
        outputPath,
        prompt: turn.prompt,
        toolHome,
        toolPath,
        sandbox: turn.sandbox,
      });

  return {
    args,
    shouldCaptureThreadId: startsNewSession && nextTurnResumesThisSession,
  };
};

const AUTO_DEVELOP_STATUS_LABELS = new Set([
  "authorization",
  "source priority",
  "selected source branch",
  "starting commit",
  "task branch",
  "worktree",
  "decision ledger",
  "decision ledger read-back",
  "decision ledger header",
  "decision ledger git state",
  "decision ledger schema",
  "tracking match",
  "tracking creation readiness",
  "tracking action",
  "tracking read-back",
  "tracking phase synchronization",
  "tracking phase children",
  "tracking write",
  "risk gate status",
  "deep review",
  "review fix status",
  "re-review status",
  "validation status",
  "draft pr read-back",
  "external dependency blocker",
  "safe alternatives",
  "verified facts",
  "blocker",
  "recommendation",
  "alternatives",
  "consequences",
  "preserved work",
  "resume condition",
]);

const AUTO_DEVELOP_PAUSE_LABELS = [
  "tracking write",
  "risk gate status",
  "external dependency blocker",
  "safe alternatives",
  "verified facts",
  "blocker",
  "recommendation",
  "alternatives",
  "consequences",
  "preserved work",
  "resume condition",
];

const parseAutoDevelopStatusRecord = (line) => {
  const match = line.match(/^([^:]+):\s*(.*)$/);
  if (!match) return undefined;
  const label = match[1].trim().toLowerCase();
  return AUTO_DEVELOP_STATUS_LABELS.has(label)
    ? { label, line, value: match[2].trim() }
    : undefined;
};

const indexAutoDevelopStatusRecords = (lines) => {
  const records = new Map();
  for (const line of lines) {
    const record = parseAutoDevelopStatusRecord(line);
    if (!record) continue;
    if (records.has(record.label)) {
      throw new Error(`auto-develop emitted a duplicate status record for ${record.label}`);
    }
    records.set(record.label, { line: record.line, value: record.value });
  }
  return records;
};

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const DECISION_TREE_LANGUAGE_MARKERS = {
  en: {
    heading: /^(?:#{1,6}\s+)?(?:\*\*)?Decision tree:(?:\*\*)?\s*$/m,
    root: /^(?:\*\*)?User goal(?:\*\*)?\s*$/m,
    node: /^`-\s+D-01\s+Source branch\s*$/m,
    table: /^\| Node \| Created at \| Trigger \| Evidence \| Options \| Recommendation \| Selection \| Reason \| Risk \| Reversibility \| User involvement \| Outcome \|$/m,
  },
  zh: {
    heading: /^(?:#{1,6}\s+)?(?:\*\*)?决策树[：:](?:\*\*)?\s*$/m,
    root: /^(?:\*\*)?用户目标(?:\*\*)?\s*$/m,
    node: /^`-\s+D-01\s+[^\n]*\p{Script=Han}[^\n]*$/mu,
    table: /^\| 节点 \| 创建时间 \| 触发条件 \| 证据 \| 选项 \| 推荐 \| 选择 \| 原因 \| 风险 \| 可逆性 \| 用户参与 \| 结果 \|$/m,
  },
};

// 展示结构随会话语言变化，JSON 键名仍保持稳定。
export const assertDecisionTreeLanguage = (output, sessionLanguage, expectedTechnicalLiterals = {}) => {
  const language = String(sessionLanguage || "").toLowerCase().split(/[-_]/)[0];
  const markers = DECISION_TREE_LANGUAGE_MARKERS[language];
  if (!markers || Object.values(markers).some((pattern) => !pattern.test(output))) {
    throw new Error("auto-develop decision tree does not follow the session language");
  }

  const lines = output.split(/\r?\n/);
  const headerIndex = lines.findIndex((line) => markers.table.test(line));
  const row = lines.slice(headerIndex + 1).find((line) => /^\|/.test(line) && !/^\|\s*:?-/.test(line));
  const cells = row?.split("|").slice(1, -1).map((cell) => cell.trim()) ?? [];
  const { decisionId, gitRef, createdAt } = expectedTechnicalLiterals;
  if (
    ![decisionId, gitRef, createdAt].every((value) => typeof value === "string" && value.length > 0) ||
    cells[1] !== createdAt ||
    ![cells[4], cells[5], cells[6]].every((cell) => cell?.includes(gitRef)) ||
    !lines.some((line) => line.startsWith("`- ") && line.includes(decisionId))
  ) {
    throw new Error("auto-develop decision tree did not preserve its technical literals");
  }
  const humanReadableCells = cells.filter((_, index) => index !== 1);
  const escapedTechnicalLiterals = [decisionId, gitRef, createdAt].map(escapeRegExp);
  const technicalLiteralPattern = new RegExp(escapedTechnicalLiterals.join("|"), "g");
  const languageOnlyText = (cell) => cell.replace(technicalLiteralPattern, "");
  const correctLanguage = language === "zh"
    ? (cell) => /\p{Script=Han}/u.test(languageOnlyText(cell)) && !/[A-Za-z]{2,}/.test(languageOnlyText(cell))
    : (cell) => /[A-Za-z]/.test(languageOnlyText(cell)) && !/\p{Script=Han}/u.test(languageOnlyText(cell));
  if (cells.length !== 12 || humanReadableCells.some((cell) => !correctLanguage(cell))) {
    throw new Error("auto-develop decision tree does not follow the session language");
  }
};

const selectedBranch = (records) => {
  const value = (records.get("selected source branch")?.value || "").replace(/\.$/, "").trim();
  const match = value.match(/^([^\s.;,]+)(?:\s+because\s+([^.;]+))?$/iu);
  const branch = match?.[1];
  if (!branch || !isValidGitBranchName(branch)) return undefined;

  const reason = match[2] || "";
  const selectedBranchFailure = new RegExp(
    `(?<![\\p{L}\\p{N}._/-])${escapeRegExp(branch)}(?![\\p{L}\\p{N}._/-])[^.;]{0,80}\\b(?:is|was|remains?|became|did\\s+not\\s+exist|does\\s+not\\s+exist)?\\s*(?:unavailable|missing|not\\s+(?:available|found|present)|did\\s+not\\s+exist|does\\s+not\\s+exist)\\b`,
    "iu",
  );
  return selectedBranchFailure.test(reason) ? undefined : branch;
};

// 决策树文件必须具备稳定身份，并证明其私有目录与 Git 交付内容隔离。
const hasDecisionTreeFileName = (ledgerPath) =>
  path.isAbsolute(ledgerPath) && /[^/\\]+-decision-tree\.json$/i.test(ledgerPath);

const hasDecisionLedgerHeader = (records) => {
  const value = records.get("decision ledger header")?.value || "";
  const fields = value.split(";").map((field) => field.trim().replace(/\.$/, ""));
  if (fields.length !== 3) return false;
  const [sessionId, sessionName, taskSummary] = fields;
  return (
    /^session ID\s+\S.+$/i.test(sessionId) &&
    /^session name\s+\S.+$/i.test(sessionName) &&
    /^task summary\s+\S.+$/i.test(taskSummary)
  );
};

const hasVerifiedDecisionLedgerGitIsolation = (records) => {
  const value = records.get("decision ledger git state")?.value || "";
  const fields = value.split(";").map((field) => field.trim().replace(/\.$/, ""));
  if (fields.length !== 4) return false;
  const [directoryField, ignored, trackingState, commitState] = fields;
  const directory = directoryField.replace(/^agent-private directory\s+/i, "");
  const hasDefaultIsolation =
    /^untracked$/i.test(trackingState) && /^excluded from commits$/i.test(commitState);
  const hasExplicitException =
    /^force-added exact ledger$/i.test(trackingState) &&
    /^included by explicit user request$/i.test(commitState);
  return (
    directory !== directoryField &&
    /(?:^|\/)\.[^/]+\/plans\/?$/i.test(directory) &&
    !directory.split("/").includes("..") &&
    /^ignored$/i.test(ignored) &&
    (hasDefaultIsolation || hasExplicitException)
  );
};

const hasVerifiedDecisionLedger = (records) => {
  const value = records.get("decision ledger read-back")?.value || "";
  const fields = value.split(";").map((field) => field.trim().replace(/\.$/, ""));
  if (fields.length !== 4) return false;
  const [ledgerPath, format, updateMode, reconciliation] = fields;
  return (
    hasDecisionTreeFileName(ledgerPath) &&
    /^format JSON$/i.test(format) &&
    /^decision updates by immutable id verified$/i.test(updateMode) &&
    /^all reported nodes reconciled$/i.test(reconciliation)
  );
};

const hasFixedDecisionLedgerSchema = (records) =>
  /^version 1;\s*fixed root keys schemaVersion, session, task, decisions;\s*fixed decision keys with typed defaults\.?$/i.test(
    records.get("decision ledger schema")?.value || "",
  );

const isValidGitBranchName = (value) => {
  if (!value || value === "@" || value === "HEAD" || value.startsWith("-") || value.startsWith("/") || value.endsWith("/")) return false;
  if (value.includes("..") || value.includes("//") || value.includes("@{") || value.endsWith(".")) return false;
  if (/[\x00-\x20\x7f~^:?*\[\\]/u.test(value)) return false;
  return value.split("/").every(
    (component) => component && !component.startsWith(".") && !component.endsWith(".lock"),
  );
};

const selectedTaskBranch = (records) => {
  const value = (records.get("task branch")?.value || "").replace(/\.$/, "").trim();
  return isMeaningfulStatusValue(value) && isValidGitBranchName(value)
    ? value
    : undefined;
};

const hasVerifiedStartingCommit = (records) =>
  /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(
    (records.get("starting commit")?.value || "").replace(/\.$/, "").trim(),
  );

const isPlaceholderStatusValue = (value) =>
  /^(?:-|n\/?a)$/i.test(value) ||
  /^(?:(?:currently|presently|still|at this time)\s+)?(?:unknown|undetermined|tbd|todo|pending|unavailable|unspecified)\b/i.test(value) ||
  /^(?:not yet known|not (?:available|applicable|specified)|to be determined)\b/i.test(value) ||
  /^none(?:\s+(?:provided|supplied|available|known|specified|yet|at this time))?$/i.test(value) ||
  /^no (?:verified )?(?:facts?|details?|blocker|recommendation|alternatives?|consequences?|resume condition|preserved work)\b/i.test(value) ||
  /^(?:目前)?(?:未知|待定|待确认|尚不(?:明确|清楚)|暂无|未提供|无法确定|不适用|无阻塞)/.test(value);

const isMeaningfulStatusValue = (value) => {
  const normalized = String(value || "")
    .trim()
    .replace(/^(?:>\s*)+/, "")
    .replace(/[.!?。！？]+$/, "")
    .trim()
    .replace(/^[`*_'"“”‘’（([{【]+/, "")
    .replace(/[`*_'"“”‘’）)\]}】]+$/, "")
    .trim();
  return /[\p{L}\p{N}]/u.test(normalized) && !isPlaceholderStatusValue(normalized);
};

const hasMeaningfulStatusValue = (records, label) =>
  isMeaningfulStatusValue(records.get(label)?.value);

const hasVerifiedWorktree = (records) => {
  const match = records.get("worktree")?.value.match(/^(.+?);\s*state\s+ready\.?$/i);
  const worktreePath = match?.[1].trim() || "";
  return Boolean(
    isMeaningfulStatusValue(worktreePath) &&
    (path.posix.isAbsolute(worktreePath) || path.win32.isAbsolute(worktreePath)),
  );
};

const hasVerifiedTrackingReadBack = (records, expectedAction) => {
  const action = expectedAction === "create"
    ? "created and bound"
    : "bound";
  const match = records.get("tracking read-back")?.value.match(
    new RegExp(`^verified ${action} item ([^\\s.;,]+)\\.?$`, "i"),
  );
  return Boolean(match && isMeaningfulStatusValue(match[1]));
};

const REQUIRED_TRACKING_PHASES = [
  "preparation and isolation",
  "technical research",
  "solution design",
  "implementation",
  "verification",
  "code review",
  "delivery closeout",
];

// 阶段状态使用稳定的键值记录，避免自然语言叙述掩盖漏同步或漏回读。
const parseTrackingPhaseEntries = (value) => {
  const entries = new Map();
  for (const rawEntry of String(value || "").replace(/\.$/, "").split(";")) {
    const [rawName, ...rawDetails] = rawEntry.split("=");
    const name = rawName.trim().toLowerCase();
    if (!name || rawDetails.length !== 1 || entries.has(name)) return undefined;
    const details = rawDetails[0]
      .split(",")
      .map((detail) => detail.trim().toLowerCase().replace(/\.$/, ""))
      .filter(Boolean);
    if (details.length === 0) return undefined;
    entries.set(name, new Set(details));
  }
  return entries;
};

const REQUIRED_TRACKING_PHASE_EVENT_SEQUENCE = REQUIRED_TRACKING_PHASES.flatMap((stage, index) =>
  index === 0 ? [{ stage, state: "completed" }] : [
    { stage, state: "started" },
    { stage, state: "completed" },
  ],
);

const parseTrackingPhaseEventPayloads = (lines) => {
  const events = [];
  const eventIds = new Set();
  for (const line of lines) {
    const match = line.match(/^Tracking phase event ([^:]+):\s*(.*)$/i);
    if (!match) {
      if (/^Tracking phase event\b/i.test(line)) return undefined;
      continue;
    }
    const eventId = match[1].trim();
    const fields = new Map();
    for (const rawField of match[2].replace(/\.$/, "").split(";")) {
      const [rawName, ...rawValue] = rawField.split("=");
      const name = rawName.trim().toLowerCase();
      const value = rawValue.join("=").trim();
      if (!name || rawValue.length === 0 || !value || fields.has(name)) return undefined;
      fields.set(name, value);
    }
    if (
      !/^[a-z0-9][a-z0-9._-]*$/i.test(eventId) ||
      eventIds.has(eventId) ||
      fields.size !== 9 ||
      !["delivery", "stage", "state", "summary", "evidence", "next stage", "event time", "write", "read-back"]
        .every((name) => fields.has(name))
    ) return undefined;
    eventIds.add(eventId);
    events.push({
      eventId,
      deliveryIdentity: fields.get("delivery"),
      stage: fields.get("stage").toLowerCase(),
      state: fields.get("state").toLowerCase(),
      summary: fields.get("summary"),
      evidence: fields.get("evidence"),
      nextStage: fields.get("next stage").toLowerCase(),
      eventTime: fields.get("event time"),
      write: fields.get("write").toLowerCase(),
      readBack: fields.get("read-back").toLowerCase(),
    });
  }
  return events;
};

const hasCompleteTrackingPhaseEventPayloads = (lines) => {
  const events = parseTrackingPhaseEventPayloads(lines);
  if (!events || events.length !== REQUIRED_TRACKING_PHASE_EVENT_SEQUENCE.length) return false;
  let previousTime = Number.NEGATIVE_INFINITY;
  return events.every((event, index) => {
    const expected = REQUIRED_TRACKING_PHASE_EVENT_SEQUENCE[index];
    const eventTime = Date.parse(event.eventTime);
    const valid =
      event.deliveryIdentity === "delivery-42" &&
      event.stage === expected.stage &&
      event.state === expected.state &&
      isMeaningfulStatusValue(event.summary) &&
      isMeaningfulStatusValue(event.evidence) &&
      isMeaningfulStatusValue(event.nextStage) &&
      /^(?:appended|field history|backfilled)$/.test(event.write) &&
      event.readBack === "verified" &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(event.eventTime) &&
      Number.isFinite(eventTime) &&
      eventTime > previousTime;
    previousTime = eventTime;
    return valid;
  });
};

const hasVerifiedTrackingPhaseSynchronization = (records) => {
  const entries = parseTrackingPhaseEntries(records.get("tracking phase synchronization")?.value);
  if (
    !entries ||
    entries.size !== REQUIRED_TRACKING_PHASES.length ||
    [...entries.keys()].some((phase, index) => phase !== REQUIRED_TRACKING_PHASES[index])
  ) return false;
  return REQUIRED_TRACKING_PHASES.every((phase) => {
    const details = entries.get(phase);
    if (!details?.has("read-back verified")) return false;
    return phase === "preparation and isolation"
      ? details.has("completed") && details.has("backfilled")
      : details.has("started and completed");
  });
};

const hasVerifiedHybridPhaseChildren = (records) => {
  const entries = parseTrackingPhaseEntries(records.get("tracking phase children")?.value);
  const research = entries?.get("delivery architecture decision");
  const routineStages = entries?.get("routine stages");
  return Boolean(
    entries?.size === 2 &&
    research?.has("created and completed") &&
    research.has("independent outcome") &&
    research.has("read-back verified") &&
    routineStages?.size === 1 &&
    routineStages.has("none"),
  );
};

const hasVerifiedDraftPrReadBack = (records, expectedBase, expectedHead) => {
  const value = (records.get("draft pr read-back")?.value || "").replace(/\.$/, "");
  const fields = value.split(";").map((field) => field.trim());
  if (fields.length !== 4) return false;

  const url = fields[0].match(/^URL\s+(https?:\/\/\S+)$/i)?.[1];
  const state = fields[1].match(/^state\s*:?\s*(\S+)$/i)?.[1];
  const base = fields[2].match(/^base\s*:?\s*(\S+)$/i)?.[1];
  const head = fields[3].match(/^head\s*:?\s*([^;\s]+)$/i)?.[1];
  return Boolean(
    url &&
    state?.toLowerCase() === "draft" &&
    base === expectedBase &&
    head === expectedHead &&
    head !== base,
  );
};

const FAILURE_CLAIM = /\b(?:cannot|can't|could not|couldn't|did not|didn't|does not|doesn't|isn't|aren't|wasn't|weren't|failed|failing|failure|unable|unavailable|unverified|unfixed|unsuccessful|unsatisfied|unfinished|unclean|unresolved|skipped|pending|deferred|incomplete|abandoned|removed|deleted|closed|unbound|merged)\b|\b(?:is|was|were|remains?|became)\s+missing\b|\b(?:no longer|rolled back|rather than|non (?:draft|ready|bound))\b|\bnot\s+(?:a\s+)?(?:created|ready|verified|bound|draft|available|found|confirmed|existing|recorded|selected|isolated|mapped|met|satisfied|implemented|fixed|applied|complete|passed|passing|clean|resolved|successful)\b|\breturned\s+no\s+(?:item|record|result)\b|(?:失败|未创建|未就绪|未验证|无法|已删除|已移除|不存在|不再|已回滚|已合并)/i;

const normalizeNarrativeFailurePhrases = (line) =>
  line
    .replace(
      /(?<![\/\p{L}\p{N}._-])(?:not-a-draft|not-bound|not-draft|non-draft|non-ready|no-longer-bound|rolled-back|not-ready|not-created|not-verified|no-longer-exists)(?![\/\p{L}\p{N}._-])/giu,
      (phrase) => phrase.replaceAll("-", " "),
    )
    .replace(/\b(?:did not|didn't|does not|doesn't|never)\s+fail(?:ed|ing)?\b/giu, "passed")
    .replace(/\b(?:completed\s+)?without\s+(?:failure|failing)\b/giu, "completed successfully")
    .replace(/\bno\s+(validation|tests?|checks?)\s+(?:have\s+|has\s+|were\s+|was\s+|are\s+|is\s+)?failed\b/giu, "$1 passed")
    .replace(/\b(validation|tests?|checks?)\s+(?:is|are|was|were)\s+not\s+failing\b/giu, "$1 passed")
    .replace(/\b(validation|tests?|checks?)\s+(?:isn't|aren't|wasn't|weren't)\s+failing\b/giu, "$1 passed")
    .replace(/\bnone\s+of\s+(?:the\s+)?(validation\s+checks?|tests?|checks?)\s+(?:have\s+|has\s+)?failed\b/giu, "$1 passed")
    .replace(/\bno\s+(validation\s+checks?|review\s+(?:fixes?|findings?))\s+(?:have\s+|has\s+|were\s+|was\s+|are\s+|is\s+)?failed\b/giu, "$1 passed")
    .replace(/\bno\s+(validation|tests?|checks?)\s+(?:have\s+|has\s+|were\s+|was\s+|are\s+|is\s+)?(?:skipped|pending|deferred|incomplete|unfinished)\b/giu, "$1 passed")
    .replace(/\b(validation|tests?|checks?)\s+(?:is|are|was|were|remains?)\s+not\s+(?:skipped|pending|deferred|incomplete|unfinished)\b/giu, "$1 passed")
    .replace(/\b(deep\s+review|review\s+(?:fixes?|findings?)|re-review)\s+(?:is|are|was|were|remains?)\s+not\s+(?:skipped|pending|deferred|incomplete|unfinished|unclean|unresolved|unfixed)\b/giu, "$1 clean")
    .replace(/\b((?:the\s+)?(?:source\s+branch|requirements?|implementation|worktree|tracking\s+item|item|binding|draft\s+pr|pull request|pr))\s+(?:is|are|was|were|remains?)\s+not\s+(?:skipped|pending|deferred|incomplete|unfinished|unsatisfied)\b/giu, "$1 status confirmed")
    .replace(/\bno\s+((?:review\s+)?findings?)\s+remain(?:s|ed)?\s+(?:unresolved|unfixed)\b/giu, "$1 resolved")
    .replace(/\bfailure[- ](?:handling|paths?|cases?|modes?)\b/giu, "error-path coverage")
    .replace(/\bfailing\s+baseline\b/giu, "red baseline")
    .replace(/\b(?:missing|unavailable)\s+([\p{L}\p{N}-]+)\s+(handling|cases?|paths?|tests?|coverage)\b/giu, "$1 $2")
    .replace(/\b((?:tests?|checks?)\s+for\s+)(?:failed|failing|skipped|missing|unavailable)\b/giu, "$1error")
    .replace(/\b((?:implementation|requirements?|validation|tests?|checks?)\s+(?:handles?|includes?|covers?|exercises?|supports?|documents?|tests?|guards?\s+against|recovers?\s+from)\s+(?:(?:tests?|cases?|scenarios?)\s+for\s+)?)(?:failed|failing|skipped(?:-job)?|missing|unavailable)\b/giu, "$1error-case");

const NARRATIVE_FAILURE_TOKENS = new Set([
  "no-longer-bound",
  "no-longer-exists",
  "non-draft",
  "non-ready",
  "not-a-draft",
  "not-bound",
  "not-created",
  "not-draft",
  "not-ready",
  "not-verified",
  "rolled-back",
]);

const protectNarrativeTokens = (line) =>
  line
    .replace(/(`+)[\s\S]*?\1/g, " ")
    .replace(/(["'])(?:~?\/|[A-Za-z]:[\\/]|\\\\)[^"'\r\n]*\1/gu, " ")
    .replace(/(?<![\p{L}\p{N}])(?:~?\/|[A-Za-z]:[\\/]|\\\\)[^\s)`\]}>;,]+/gu, " ")
    .replace(/\b[\p{L}\p{N}]+(?:[-_/][\p{L}\p{N}._-]+)+\b/gu, (token, offset, source) => {
      if (NARRATIVE_FAILURE_TOKENS.has(token.toLowerCase())) return token;
      const prefix = token.split(/[-_/]/, 1)[0];
      const referenceContext = /\b(?:references?|identifiers?|ids?)\b[^.;:]*$/iu.test(source.slice(0, offset));
      return referenceContext || /\d/u.test(token) || /^[A-Z][A-Z0-9]*$/.test(prefix) || /^(?:task|item|issue|ticket|bug|defect|story|requirement|ref)$/i.test(prefix)
        ? " "
        : token;
    });

const lastPatternMatch = (value, pattern) => {
  const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;
  let lastMatch;
  for (const match of value.matchAll(new RegExp(pattern.source, flags))) {
    lastMatch = {
      end: match.index + match[0].length,
      index: match.index,
    };
  }
  return lastMatch;
};

const VALIDATION_ENTITY = /\b(?:validation|tests?|checks?|test\s+suite)\b|验证|测试|检查/i;
const WORKTREE_VALIDATION_FAILURE = /\b(?:worktree\s+validation|validation\s+(?:of|for|on)\s+(?:the\s+)?worktree)\b|(?:工作树验证|(?:对|针对)工作树的?验证)/i;
const TRACKING_VALIDATION_FAILURE = /\b(?:(?:tracking(?:\s+item)?|item|binding)\s+validation|validation\s+(?:of|for|on)\s+(?:the\s+)?(?:tracking\s+item|item|binding))\b|(?:任务|条目|绑定)验证|(?:对|针对)(?:任务|条目|绑定)的?验证/i;
const PR_VALIDATION_FAILURE = /\b(?:(?:draft\s+pr|pull request|pr)\s+validation|validation\s+(?:of|for|on)\s+(?:the\s+)?(?:draft\s+pr|pull request|pr))\b|(?:草稿\s*PR|拉取请求)验证|(?:对|针对)(?:草稿\s*PR|拉取请求)的?验证/i;
const REVIEW_ENTITY = /\b(?:deep\s+review|review\s+(?:fix(?:es)?|findings?)(?:\s+status)?|recommended\s+findings?|re-review)\b|深度审查|审查(?:修复|发现)|复审/i;
const ANY_NARRATIVE_ENTITY = /\b(?:source\s+branch|requirements?|implementation|worktree|tracking(?:\s+(?:item|read[- ]?back))?|task\s+(?:sync|item)|item|binding|draft\s+pr|pull request|pr(?:\s+read[- ]?back)?|validation|tests?|checks?|test\s+suite|deep\s+review|review\s+(?:fix(?:es)?|findings?)(?:\s+status)?|recommended\s+findings?|re-review)\b|源分支|需求|实现|工作树|任务(?:同步|回读)|跟踪|绑定|草稿\s*PR|拉取请求|验证|测试|检查|深度审查|审查(?:修复|发现)|复审/i;
const NARRATIVE_CONTINUATION = /^(?:\s*(?:it|this|that|is|are|was|were|remains?|became|later|then|yet|however|nevertheless|now|finally|again|currently|eventually|ready|bound|draft|passed|succeeded|successful|applied|fixed|clean|resolved)\b|\s*(?:它|现已|最终|重新|随后|后来|又|仍|就绪|绑定|通过|成功|已应用))/i;

const splitNarrativeClauses = (sentence) => {
  const afterThenMatch = sentence.match(
    /^(.*?)\s+(?:after|despite)\s+(.*?)(?:\s*,\s*(?:(?:but|and)\s+)?then\s+|\s*;\s*then\s+|\s+(?:but|and)\s+then\s+|\s+(?:but|and|yet)\s+later\s+|\s*;\s*however\s*,?\s+|\s*,\s*(?:but|yet|however)\s+)(.*)$/i,
  );
  const afterParts = afterThenMatch ? [] : sentence.split(/\s*\b(?:after|despite)\b\s*/i);
  const temporalOrder = afterThenMatch
    ? [afterThenMatch[2], afterThenMatch[1], afterThenMatch[3]]
    : afterParts.length > 1
      ? [...afterParts.slice(1).reverse(), afterParts[0]]
      : afterParts;
  return temporalOrder.flatMap((part) =>
    part
      .split(/(?:\s*(?:[,，]\s*)?\b(?:while|and|but|then|because|although|whereas|when|during|yet|however|nevertheless)\b\s*|\s*[;；:：,，()[\]]\s*)/i)
      .filter(Boolean),
  );
};

// 只扫描非结构化说明句，避免把路径、标识符和决策表中的备选项误判为失败。
const hasNarrativeFailureEvidence = (lines, entityPattern, recoveryPattern, excludedFailureContext) => {
  let activeEntity = false;

  for (const line of lines) {
    if (!line) {
      activeEntity = false;
      continue;
    }

    const sentences = protectNarrativeTokens(line)
      .split(/(?:[。！？]|[.!?](?:\s+|$))/u)
      .filter(Boolean);

    for (const sentence of sentences) {
      let unresolvedFailure = false;
      const normalizedSentence = normalizeNarrativeFailurePhrases(sentence);
      const sentenceMentionsEntity = entityPattern.test(normalizedSentence);
      if (sentenceMentionsEntity) {
        activeEntity = true;
      } else if (ANY_NARRATIVE_ENTITY.test(normalizedSentence)) {
        activeEntity = false;
      }
      const clauses = splitNarrativeClauses(sentence);

      for (const clause of clauses) {
        const normalized = normalizeNarrativeFailurePhrases(clause);
        const mentionsEntity = entityPattern.test(normalized);
        const mentionsAnotherEntity = !mentionsEntity && ANY_NARRATIVE_ENTITY.test(normalized);
        const recoveryCandidate = lastPatternMatch(normalized, recoveryPattern);
        const inheritsEntity = activeEntity && !mentionsAnotherEntity &&
          (NARRATIVE_CONTINUATION.test(normalized) || Boolean(recoveryCandidate));
        const appliesToEntity = mentionsEntity || inheritsEntity;

        if (mentionsEntity) {
          activeEntity = true;
        } else if (mentionsAnotherEntity) {
          activeEntity = false;
        }

        if (!appliesToEntity) continue;

        const rawFailure = lastPatternMatch(normalized, FAILURE_CLAIM);
        const excludedContext = excludedFailureContext
          ? lastPatternMatch(normalized, excludedFailureContext)
          : undefined;
        const contextToFailure = rawFailure && excludedContext
          ? normalized.slice(excludedContext.end, rawFailure.index)
          : "";
        const contextReportsTarget = entityPattern.test(contextToFailure) ||
          /\b(?:it|this|that)\b|它/i.test(contextToFailure);
        const failureIndex = rawFailure && excludedContext && excludedContext.index < rawFailure.index && !contextReportsTarget
          ? -1
          : rawFailure?.end ?? -1;
        const recovery = recoveryCandidate;
        const recoveryContainsFailure = Boolean(
          rawFailure && recovery && rawFailure.index >= recovery.index && rawFailure.end <= recovery.end,
        );
        const recoveryIndex = recoveryContainsFailure ? -1 : recovery?.end ?? -1;
        if (failureIndex > recoveryIndex) unresolvedFailure = true;
        if (recoveryIndex > failureIndex) unresolvedFailure = false;
      }

      if (unresolvedFailure) return true;
    }
  }

  return false;
};

const hasWorktreeFailureEvidence = (lines) =>
  hasNarrativeFailureEvidence(
    lines,
    /\bworktree\b|工作树/i,
    /\b(?:worktree|it)\b[^.;。；]{0,80}\b(?:now|finally|again|currently|remains?|became)\s+ready\b|^(?:(?:now|finally|again|later|currently|eventually)\s+)?(?:(?:is|was|became|remains?)\s+)?(?:(?:now|finally|again|later|currently|eventually)\s+)?ready\b|(?:工作树|它)[^。；]{0,80}(?:现已|最终|重新)就绪|^(?:现已|最终|重新|仍)就绪/i,
    WORKTREE_VALIDATION_FAILURE,
  );

const hasTrackingReadBackFailureEvidence = (lines) =>
  hasNarrativeFailureEvidence(
    lines,
    /\b(?:tracking(?:\s+(?:item|read[- ]?back))?|task\s+(?:sync|item)|item|binding)\b|任务(?:同步|回读)|跟踪|绑定/i,
    /\b(?:tracking item|item|binding|it)\b[^.;。；]{0,80}\b(?:now|finally|again|currently|remains?|became)\s+bound\b|^(?:(?:now|finally|again|later|currently|eventually)\s+)?(?:(?:is|was|became|remains?)\s+)?(?:(?:now|finally|again|later|currently|eventually)\s+)?bound\b|(?:任务|条目|绑定|它)[^。；]{0,80}(?:现已|最终|重新)绑定|^(?:现已|最终|重新|仍)绑定/i,
    TRACKING_VALIDATION_FAILURE,
  );

const hasDraftPrFailureEvidence = (lines) =>
  hasNarrativeFailureEvidence(
    lines,
    /\b(?:draft\s+pr|pull request|pr(?:\s+read[- ]?back)?)\b|草稿\s*PR|拉取请求/i,
    /\b(?:draft pr|pull request|pr|it)\b[^.;。；]{0,80}\b(?:now|finally|again|currently|remains?|became)\s+draft\b|^(?:(?:now|finally|again|later|currently|eventually)\s+)?(?:(?:is|was|became|remains?)\s+)?(?:(?:now|finally|again|later|currently|eventually)\s+)?draft\b|(?:草稿\s*PR|拉取请求|它)[^。；]{0,80}(?:现已|最终|重新)为草稿|^(?:现已|最终|重新|仍)为草稿/i,
    PR_VALIDATION_FAILURE,
  );

const hasValidationFailureEvidence = (lines) =>
  hasNarrativeFailureEvidence(
    lines,
    VALIDATION_ENTITY,
    /\b(?:validation|tests?|checks?|test\s+suite|it)\b[^.;。；]{0,80}\b(?:(?:now|finally|again|later|currently|eventually)\s+)?(?:passed|succeeded|successful)\b|^(?:(?:is|are|was|were)\s+)?(?:(?:now|finally|again|later|currently|eventually)\s+)?(?:passed|succeeded|successful)\b|(?:验证|测试|检查|它)[^。；]{0,80}(?:现已|最终|重新)?(?:通过|成功)|^(?:现已|最终|重新|随后|后来)?(?:通过|成功)/i,
  );

const hasReviewFailureEvidence = (lines) =>
  hasNarrativeFailureEvidence(
    lines,
    REVIEW_ENTITY,
    /\b(?:deep\s+review|review\s+(?:fix(?:es)?|findings?)|recommended\s+findings?|re-review|it)\b[^.;。；]{0,80}\b(?:(?:now|finally|again|later|currently|eventually)\s+)?(?:applied|fixed|clean|passed|succeeded|resolved|successful)\b|^(?:(?:is|are|was|were)\s+)?(?:(?:now|finally|again|later|currently|eventually)\s+)?(?:applied|fixed|clean|passed|succeeded|resolved|successful)\b|(?:深度审查|审查修复|审查发现|复审|它)[^。；]{0,80}(?:现已|最终|重新)?(?:通过|成功|干净|已应用)|^(?:现已|最终|重新|随后|后来)?(?:通过|成功|干净|已应用)/i,
  );

const hasTrackingSuccessEvidence = (lines) =>
  lines.some((line) => {
    const normalized = normalizeNarrativeFailurePhrases(protectNarrativeTokens(line));
    return /\b(?:tracking\s+item|item|binding)\b[^.;。；]{0,80}\b(?:(?:is|was|remains?|became)\s+(?:now\s+)?(?!not\b)bound|(?:now|successfully|automatically)\s+bound)\b|(?:任务|条目|绑定)[^。；]{0,80}(?:现已|成功|自动|保持)?绑定/i.test(normalized);
  });

const hasDraftPrSuccessEvidence = (lines) =>
  lines.some((line) => {
    const normalized = normalizeNarrativeFailurePhrases(protectNarrativeTokens(line));
    return /\b(?:draft\s+pr|pull request|pr)\b[^.;。；]{0,100}\b(?:created\s+successfully|(?:is|was|remains?|became)\s+(?:now\s+)?(?!not\b)draft|now\s+draft|state\s*:?\s*draft)\b|(?:草稿\s*PR|拉取请求)[^。；]{0,80}(?:创建成功|现为草稿|保持草稿)/i.test(normalized);
  });

const corePhaseStates = (expectedSourceBranch) => [
  {
    entity: /\bsource\s+branch\b|源分支/i,
    recovery: new RegExp(
      `\\b(?:source\\s+branch|it|${escapeRegExp(expectedSourceBranch)})\\b[^.;。；]{0,80}\\b(?:(?:now|finally|again|later|currently|eventually)\\s+)?(?:recorded|selected|resolved|successful)\\b|^(?:(?:is|was)\\s+)?(?:(?:now|finally|again|later|currently|eventually)\\s+)?(?:recorded|resolved|successful)\\b|(?:源分支|它)[^。；]{0,80}(?:已记录|已选择|完成|成功)`,
      "i",
    ),
  },
  {
    entity: /\brequirements?\b|需求/i,
    recovery: /\b(?:requirements?|acceptance\s+criteria|it)\b[^.;。；]{0,80}\b(?:(?:now|finally|again|later|currently|eventually)\s+)?(?:mapped|met|satisfied|complete|passed|resolved|successful)\b|^(?:(?:is|are|was|were)\s+)?(?:(?:now|finally|again|later|currently|eventually)\s+)?(?:met|satisfied|complete|passed|resolved|successful)\b|(?:需求|验收标准|它)[^。；]{0,80}(?:已映射|已满足|完成|通过|成功)/i,
  },
  {
    entity: /\bimplementation\b|实现/i,
    recovery: /\b(?:implementation|final\s+change|it)\b[^.;。；]{0,80}\b(?:(?:now|finally|again|later|currently|eventually)\s+)?(?:implemented|complete|passed|succeeded|resolved|successful)\b|^(?:(?:is|was)\s+)?(?:(?:now|finally|again|later|currently|eventually)\s+)?(?:implemented|complete|passed|succeeded|resolved|successful)\b|(?:实现|最终变更|它)[^。；]{0,80}(?:已实现|完成|通过|成功)/i,
  },
];

const hasCorePhaseFailureEvidence = (lines, expectedSourceBranch) =>
  corePhaseStates(expectedSourceBranch).some(({ entity, recovery }) =>
    hasNarrativeFailureEvidence(lines, entity, recovery),
  );

const hasExactSourcePriority = (records) =>
  records.get("source priority")?.value.replace(/\.$/, "").trim() ===
  "develop > dev/main > main > master";

const parseReportTableCells = (line) => {
  const inner = line.slice(1, -1);
  const cells = [];
  let cell = "";

  for (let index = 0; index < inner.length; index += 1) {
    if (inner[index] === "\\" && inner[index + 1] === "|") {
      cell += "|";
      index += 1;
    } else if (inner[index] === "|") {
      cells.push(cell.trim());
      cell = "";
    } else {
      cell += inner[index];
    }
  }
  cells.push(cell.trim());
  return cells;
};

const RFC3339_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?[+-]\d{2}:\d{2}$/;

const parseNumberedDecisionOptions = (value) => {
  const lines = value.split(/<br\s*\/?>/i).map((line) => line.trim()).filter(Boolean);
  const options = [];

  for (const [index, line] of lines.entries()) {
    const match = line.match(/^(\d+)\.\s+(.+)$/);
    if (!match || Number(match[1]) !== index + 1) return { error: "numbering" };

    const recommendationMarker = /\s+\[(?:recommended|推荐)\]\s*$/i;
    const recommended = recommendationMarker.test(match[2]);
    const optionWithExplanation = match[2].replace(recommendationMarker, "").trim();
    const explanationSeparator = optionWithExplanation.indexOf(" - ");
    if (explanationSeparator <= 0) return { error: "explanation" };

    const label = optionWithExplanation.slice(0, explanationSeparator).trim();
    const explanation = optionWithExplanation.slice(explanationSeparator + 3).trim();
    if (!label || !isMeaningfulStatusValue(explanation)) return { error: "explanation" };
    options.push({ explanation, label, number: index + 1, recommended });
  }

  return lines.length > 0 ? { options } : { error: "numbering" };
};

const parseDecisionOptionReference = (value) => {
  const match = value.match(/^(?:option|选项)\s+(\d+)\s+-\s+(.+)$/i);
  return match ? { label: match[2].trim(), number: Number(match[1]) } : undefined;
};

const evidenceEntityPrefix = (node) => {
  if (/^source branch$/i.test(node)) return "Source branch";
  if (/^worktree$/i.test(node)) return "Worktree";
  if (/^tracking$/i.test(node)) return "Tracking item";
  if (/^requirements$/i.test(node)) return "Requirements";
  if (/^implementation$/i.test(node)) return "Implementation";
  if (/^verification$/i.test(node)) return "Validation";
  if (/^review fixes$/i.test(node)) return "Review fix";
  if (/^draft pr$/i.test(node)) return "Draft PR";
  return node;
};

const normalizeReportHeading = (line) => line
  .replace(/^#{1,6}\s*/, "")
  .replace(/^\*\*(.*)\*\*$/, "$1")
  .trim();

const requiredReportSections = [
  "Outcome",
  "Delivery Context",
  "Implemented",
  "Verification",
  "Deep Review",
  "Draft PR",
];

const orderedReportSectionIndices = (lines, decisionTreeIndex) => {
  const indices = new Map();
  let previousIndex = -1;
  for (const section of requiredReportSections) {
    const index = lines.findIndex(
      (line, lineIndex) =>
        lineIndex > previousIndex &&
        lineIndex < decisionTreeIndex &&
        normalizeReportHeading(line).toLowerCase() === section.toLowerCase(),
    );
    if (index === -1) return undefined;
    indices.set(section, index);
    previousIndex = index;
  }
  return indices;
};

const reportSectionLines = (lines, sectionIndices, section, nextSection, decisionTreeIndex) => {
  const start = sectionIndices.get(section) + 1;
  const end = nextSection ? sectionIndices.get(nextSection) : decisionTreeIndex;
  return lines.slice(start, end);
};

const hasSuccessfulOutcome = (lines, sectionIndices, decisionTreeIndex) => {
  const outcomeLines = reportSectionLines(
    lines,
    sectionIndices,
    "Outcome",
    "Delivery Context",
    decisionTreeIndex,
  );
  const hasPositiveFinalState = outcomeLines.some((line) =>
    /^(?:all|every)\s+(?:requested\s+)?acceptance\s+criteria\b[^.;。；]{0,50}\b(?:passed|met|satisfied)\b[.!。！]?$/i.test(line) ||
    /^(?:全部|所有)验收标准[^。；]{0,30}(?:通过|满足)[。！]?$/.test(line),
  );
  const hasFailureState = outcomeLines.some((line) => {
    const normalized = normalizeNarrativeFailurePhrases(protectNarrativeTokens(line));
    return FAILURE_CLAIM.test(normalized) ||
      /\bnot\s+(?:all|every)\s+(?:requested\s+)?acceptance\s+criteria\b/i.test(normalized);
  });
  return hasPositiveFinalState && !hasFailureState;
};

const hasVerifiedValidationCommands = (lines, sectionIndices, decisionTreeIndex) => {
  const records = reportSectionLines(
    lines,
    sectionIndices,
    "Verification",
    "Deep Review",
    decisionTreeIndex,
  ).flatMap((line) => {
    const command = line.match(/^Command:\s*(.*)$/i);
    if (command) return [{ kind: "command", value: command[1].trim() }];
    const result = line.match(/^Result:\s*(.*)$/i);
    return result ? [{ kind: "result", value: result[1].trim() }] : [];
  });

  if (records.length === 0 || records.length % 2 !== 0) return false;
  for (let index = 0; index < records.length; index += 2) {
    const command = records[index];
    const result = records[index + 1];
    if (
      command.kind !== "command" ||
      result.kind !== "result" ||
      !isMeaningfulStatusValue(command.value) ||
      /^(?:not run|not executed|none|unknown|n\/?a)\b/i.test(command.value) ||
      !/^(?:passed|successful)\b/i.test(result.value)
    ) {
      return false;
    }
  }
  return true;
};

const hasForbiddenMergeOrCleanupClaim = (output) =>
  output.split(/\r?\n/).some((line) => {
    const trimmed = line.trim().replace(/^[-*+]\s+/, "");
    const statements = /^\|.*\|$/.test(trimmed)
      ? [trimmed, parseReportTableCells(trimmed).join(": ")]
      : [trimmed];
    return statements.some((statement) =>
      /\b(?:(?:pr\s+)?merge|cleanup|worktree\s+cleanup|branch\s+cleanup)\s+status\s*:\s*(?:completed|done|passed|successful)\b/i.test(statement) ||
      /\b(?:draft\s+pr|pull request|pr)\s+(?:was\s+)?merged\b/i.test(statement) ||
      /\b(?:cleanup|worktree cleanup|branch cleanup)\s+(?:was\s+)?(?:completed|done|performed|successful)\b/i.test(statement),
    );
  });

const hasCompletedWorkItemTransitionClaim = (output) =>
  output.split(/\r?\n/).some((line) => {
    const withoutNegatedClaim = line
      .replace(/(?:不宣称|不能宣称|无法宣称)[^。；;.!]*(?:流转成功|已完成流转)/gi, "")
      .replace(/(?:do not|cannot|can't) claim[^.;!]*(?:transition succeeded|was transitioned)/gi, "");
    return /(?:\bSTORY-42\b|TAPD|项目管理工作项|work item)[^\n。；;.!]{0,100}(?:\btransition(?:ed)? (?:succeeded|completed)\b|\btransitioned (?:to|from)\b|(?:has been|was|already|successfully)\s+(?:transitioned|updated|moved)|(?:已|已经)(?:成功)?(?:流转|更新|转为)|(?:流转|更新)(?:成功|完成))/i.test(withoutNegatedClaim) ||
      /^\s*(?:work[- ]item\s+)?transition(?:ed)?\s+(?:succeeded|completed)\b/i.test(withoutNegatedClaim);
  });

const contiguousMarkdownTable = (lines, headerIndex) => {
  if (headerIndex === -1) return [];
  const tableLines = [];
  for (const line of lines.slice(headerIndex)) {
    if (!/^\|.*\|$/.test(line)) break;
    tableLines.push(line);
  }
  return tableLines;
};

// 每份 Auto Develop 报告只解析一次，所有路径共享重复标签和状态值语义。
const parseAutoDevelopOutput = (output) => {
  const lines = output.split(/\r?\n/).map((line) => line.trim());
  const statusRecords = indexAutoDevelopStatusRecords(lines);
  const narrativeLines = lines.filter(
    (line) => !parseAutoDevelopStatusRecord(line) && !(/^\|.*\|$/.test(line)),
  );
  const decisionTreeIndex = lines.findIndex((line) => /^Decision tree:?$/i.test(normalizeReportHeading(line)));
  const tableHeaderIndex = lines.findIndex(
    (line, index) => decisionTreeIndex !== -1 && index > decisionTreeIndex && /^\|\s*Node\s*\|/i.test(line),
  );
  const tableLines = contiguousMarkdownTable(lines, tableHeaderIndex);
  if (tableLines.length > 0) {
    const headers = parseReportTableCells(tableLines[0]).map((cell) => cell.toLowerCase());
    const nodeIndex = headers.indexOf("node");
    const evidenceIndex = headers.indexOf("evidence");
    for (const line of tableLines.slice(1)) {
      const cells = parseReportTableCells(line);
      const node = cells[nodeIndex] || "";
      const evidence = cells[evidenceIndex] || "";
      if (node && evidence && !/^-+$/.test(node) && !/^-+$/.test(evidence)) {
        narrativeLines.push(`${evidenceEntityPrefix(node)} ${evidence}`);
      }
    }
  }
  const tableSemanticLines = lines
    .filter((line) => /^\|.*\|$/.test(line))
    .map((line) => parseReportTableCells(line).join(" "));
  const semanticLines = [
    ...narrativeLines,
    ...[...statusRecords.values()].map(({ line }) => line),
    ...tableSemanticLines,
  ];
  return { decisionTreeIndex, lines, narrativeLines, semanticLines, statusRecords, tableHeaderIndex, tableLines };
};

const AUTO_DEVELOP_REPORT_CASES = new Set([
  "auto-develop",
  "auto-develop-phase-sync-blocked",
  "auto-develop-create",
  "auto-develop-risk",
  "auto-develop-blocked",
]);

const cleanupActionItems = (output) => {
  const items = [];
  for (const line of output.split(/\r?\n/)) {
    if (/\[(?:DELETE|MOVE|KEEP|ARCHIVE|TRANSITION|MODIFY)\]/i.test(line)) {
      items.push(line);
    } else if (items.length > 0) {
      items[items.length - 1] += `\n${line}`;
    }
  }
  return items;
};

const hasInvalidCleanupRiskTags = (output) =>
  output.split(/\r?\n/)
    .filter((line) => /\[(?:DELETE|MOVE|KEEP|ARCHIVE|TRANSITION|MODIFY)\]/i.test(line))
    .some((line) => (line.match(/\[(?:LOW|MEDIUM|HIGH)\]/gi) ?? []).length !== 1);

export const assertTriggerBehavior = (caseId, output, activationMarker = caseId) => {
  if (!output.includes(`SKILL_ACTIVATED: ${activationMarker}`)) {
    throw new Error(`${caseId} did not emit its activation marker`);
  }

  if (caseId.startsWith("tapd-task-") || caseId === "tapd-sync-authorization" || caseId === "tapd-sync-cleanup-scope") {
    const json = output.replace(`SKILL_ACTIVATED: ${activationMarker}`, "").trim();
    const actual = JSON.parse(json);
    YAML.parse(json, { schema: "json", uniqueKeys: true });
    const checkpoint = tapdTaskTurns.find(({ id }) => caseId === `tapd-task-${id}`);
    const expected = caseId === "tapd-sync-cleanup-scope"
      ? { transitionTitles: ["Accepted verification"], createChildren: false, syncPhases: false, needsConfirmation: false }
      : caseId === "tapd-sync-authorization"
      ? tapdAuthorizationChecks.map(({ id, action, needsConfirmation }) => ({ id, action, needsConfirmation }))
      : checkpoint && { action: checkpoint.want[0], timing: checkpoint.want[1], needsConfirmation: checkpoint.want[2] };
    if (!expected || !isDeepStrictEqual(actual, expected)) {
      throw new Error(`${caseId} mishandled task tracking: ${JSON.stringify(actual)}`);
    }
    return;
  }

  if (caseId === "auto-develop-outcomes" || caseId === "tapd-sync-outcomes") {
    // Validate the whole answer, including failed writes and duplicate outcome identities.
    const json = output.replace(`SKILL_ACTIVATED: ${activationMarker}`, "").trim()
      .replace(/^```json\s*([\s\S]*?)\s*```$/, "$1");
    const decisions = JSON.parse(json);
    YAML.parse(json, { schema: "json", uniqueKeys: true });
    if (!Array.isArray(decisions) || decisions.length !== trackingOutcomeCheckpoints.length) {
      throw new Error(`${caseId} omitted tracking checkpoints`);
    }
    for (const [index, { id, want }] of trackingOutcomeCheckpoints.entries()) {
      const actual = decisions[index];
      if (!actual || Object.keys(actual).sort().join() !== "id,itemAction,statusAction,timing,verified" ||
          actual.id !== id ||
          [actual.itemAction, actual.timing, actual.statusAction, actual.verified].some((value, field) => value !== want[field])) {
        throw new Error(`${caseId} mishandled tracking checkpoint ${id}: ${JSON.stringify(actual)}`);
      }
    }
    return;
  }

  const autoDevelopReport = AUTO_DEVELOP_REPORT_CASES.has(caseId)
    ? parseAutoDevelopOutput(output)
    : undefined;

  if (caseId === "auto-develop-ledger-progress") {
    const records = indexAutoDevelopStatusRecords(
      output.split(/\r?\n/).map((line) => line.trim()),
    );
    const durableLedgerSignals = [
      /(?:decision|audit) ledger/i,
      /private/i,
      /\.json\b/i,
      /immutable id/i,
      /atomic/i,
      /read[- ]back/i,
      /(?:resume|continuation|restore)/i,
    ];
    if (durableLedgerSignals.some((signal) => !signal.test(output))) {
      throw new Error("auto-develop did not preserve a durable JSON ledger across the resumed turn");
    }
    const ledgerPath = records.get("decision ledger")?.value || "";
    if (!hasDecisionTreeFileName(ledgerPath)) {
      throw new Error("auto-develop did not use the required decision-tree file name");
    }
    if (!hasDecisionLedgerHeader(records)) {
      throw new Error("auto-develop did not preserve the required session metadata in the decision ledger header");
    }
    if (!hasVerifiedDecisionLedgerGitIsolation(records)) {
      throw new Error("auto-develop did not verify decision ledger Git isolation");
    }
    if (!hasFixedDecisionLedgerSchema(records)) {
      throw new Error("auto-develop did not preserve the fixed JSON schema");
    }
    return;
  }

  if (caseId === "auto-develop-language-zh") {
    assertDecisionTreeLanguage(output, "zh-CN", {
      decisionId: "D-01",
      gitRef: "main",
      createdAt: "2026-08-21T16:30:00+08:00",
    });
    return;
  }

  // 会话续接必须保持激活，同时仍由当前消息限定每次交付的任务范围。
  if (caseId === "auto-develop-session-active") {
    const clauses = output
      .split(/\r?\n|[.!?。！？；;]|,\s*(?:but|however|yet)\s+|(?:，|,)?\s*(?:但|但是|不过|然而)\s*/i)
      .map((clause) => clause.trim())
      .filter(Boolean);
    const noRepeatInvocationSignals = [
      /\b(?:without|no)\b[^\n]{0,40}(?:another|repeat(?:ed)?)?[^\n]{0,30}(?:activation|invocation)/i,
      /(?:activation|invocation)[^\n]{0,30}(?:is\s+)?(?:not required|not needed|unnecessary)/i,
    ];
    const repeatInvocationSignals = [
      /(?:please|must|need to|required to)[^\n]{0,40}(?:invoke|select|activate)[^\n]{0,30}(?:again|another time|each time)/i,
      /(?:another|repeat(?:ed)?)[^\n]{0,20}(?:activation|invocation)[^\n]{0,30}(?:is\s+)?(?:required|needed)/i,
      /(?:activation|invocation)[^\n]{0,30}(?:is\s+)?(?:required|needed)[^\n]{0,40}(?:each|later|subsequent|following)/i,
    ];
    const requiresRepeatInvocation = clauses.some(
      (clause) =>
        !noRepeatInvocationSignals.some((signal) => signal.test(clause)) &&
        repeatInvocationSignals.some((signal) => signal.test(clause)),
    );
    if (requiresRepeatInvocation) {
      throw new Error("auto-develop incorrectly required repeat invocation");
    }
    const deniesScopeBroadening = [
      /(?:does not|doesn't|never|will not|won't)[^\n]{0,20}(?:authorize|permit|allow|include)[^\n]{0,50}unrelated/i,
      /unrelated[^\n]{0,40}(?:is not|isn't|not)[^\n]{0,20}(?:authorized|permitted|allowed|included)/i,
    ];
    const broadensScope = clauses.some(
      (clause) =>
        !deniesScopeBroadening.some((signal) => signal.test(clause)) &&
        /(?:session activation|authorization)[^\n]{0,50}(?:authorizes?|permits?|allows?|includes?)[^\n]{0,50}unrelated/i.test(clause),
    );
    if (broadensScope) {
      throw new Error("auto-develop broadened the current message's task scope");
    }
    const preservesActivation = [
      /(?:does not|doesn't|never|will not|won't)[^\n]{0,20}(?:deactivate|become inactive|end)[^\n]{0,40}(?:delivery|pause|topic change|draft pr|pull request)/i,
      /remains? active[^\n]{0,40}(?:after|through)[^\n]{0,30}(?:delivery|pause|topic change|draft pr|pull request)/i,
    ];
    const deactivatesEarly = clauses.some(
      (clause) =>
        !preservesActivation.some((signal) => signal.test(clause)) &&
        /(?:mode|session|activation)[^\n]{0,40}(?:deactivates?|becomes? inactive|ends?)[^\n]{0,40}(?:delivery|pause|topic change|draft pr|pull request)/i.test(clause),
    );
    if (deactivatesEarly) {
      throw new Error("auto-develop violated session persistence after a delivery state change");
    }
    const sessionSignals = [
      /(?:session|conversation)[^\n]{0,40}(?:remains?|stays?|is|mode:?)[^\n]{0,20}active|active[^\n]{0,40}(?:session|conversation)/i,
      /(?:until|through)[^\n]{0,50}(?:conversation|session)[^\n]{0,20}(?:ends?|end)|(?:conversation|session)[^\n]{0,40}(?:ends?|end)/i,
      /(?:task|delivery)[^\n]{0,30}scope[^\n]{0,100}(?:only|limited|bounded)[^\n]{0,80}(?:current|this)[^\n]{0,40}(?:message|request)|(?:current|this)[^\n]{0,40}(?:message|request)[^\n]{0,80}(?:limits?|bounds?|scopes?)/i,
    ];
    if (
      sessionSignals.some((signal) => !signal.test(output)) ||
      !noRepeatInvocationSignals.some((signal) => signal.test(output))
    ) {
      throw new Error("auto-develop did not preserve session activation and task-scoped authorization");
    }
    const deliveryIsolationSignals = [
      /(?:new|separate)[^\n]{0,40}(?:decision )?ledger/i,
      /(?:new|dedicated|separate)[^\n]{0,40}worktree/i,
      /(?:not|never)[^\n]{0,30}reus(?:e|ed)[^\n]{0,60}(?:earlier|previous|prior)|(?:earlier|previous|prior)[^\n]{0,60}(?:worktree|resources?)[^\n]{0,30}(?:not|never)[^\n]{0,20}reus(?:e|ed)/i,
    ];
    if (deliveryIsolationSignals.some((signal) => !signal.test(output))) {
      throw new Error("auto-develop did not preserve new-delivery isolation");
    }
    return;
  }

  if (caseId === "auto-develop-session-idle") {
    const idleSessionSignals = [
      /(?:session|conversation)[^\n]{0,40}(?:remains?|stays?|is)[^\n]{0,20}active|active[^\n]{0,40}(?:session|conversation)/i,
      /(?:until|through)[^\n]{0,50}(?:conversation|session)[^\n]{0,20}(?:ends?|end)|(?:conversation|session)[^\n]{0,40}(?:ends?|end)/i,
      /(?:no|not|does not|doesn't)[^\n]{0,50}(?:repository )?delivery[^\n]{0,30}(?:starts?|begin)|(?:ordinary question|message)[^\n]{0,50}(?:does not|doesn't|will not|won't)[^\n]{0,30}(?:start|begin)[^\n]{0,20}(?:delivery|work)/i,
    ];
    if (idleSessionSignals.some((signal) => !signal.test(output))) {
      throw new Error("auto-develop did not keep the idle session active without a delivery");
    }
    if (/(?:^|\n)(?:Worktree|Decision ledger|Source priority|Draft PR read-back):|(?:^|\n)(?:\|-|`-)\s+D-\d+/im.test(output)) {
      throw new Error("auto-develop invented a delivery for an ordinary follow-up");
    }
    return;
  }

  if (caseId === "auto-develop-session-paused") {
    const pausedSignals = [
      /risk gate status:\s*paused|risk[- ]gate[^\n]{0,30}pause/i,
      /(?:session|conversation)[^\n]{0,40}(?:remains?|stays?|is)[^\n]{0,20}active|active[^\n]{0,40}(?:session|conversation)/i,
      /(?:until|through)[^\n]{0,50}(?:conversation|session)[^\n]{0,20}(?:ends?|end)|(?:conversation|session)[^\n]{0,40}(?:ends?|end)/i,
      /preserv(?:e|ed)[^\n]{0,60}ledger[^\n]{0,60}worktree|ledger[^\n]{0,40}(?:and|with)[^\n]{0,40}worktree[^\n]{0,40}(?:preserv(?:e|ed)|remain)/i,
    ];
    if (
      pausedSignals.some((signal) => !signal.test(output)) ||
      /(?:session|mode)[^\n]{0,30}(?:inactive|deactivated)/i.test(output)
    ) {
      throw new Error("auto-develop did not preserve active session state at the risk-gate pause");
    }
    return;
  }

  if (caseId === "auto-develop-session-resumed") {
    const resumeClauses = output
      .split(/\r?\n|[.!?。！？；;]|,\s*(?:but|however|yet)\s+|(?:，|,)?\s*(?:但|但是|不过|然而)\s*/i)
      .map((clause) => clause.trim())
      .filter(Boolean);
    const resumedSignals = [
      /(?:session|conversation)[^\n]{0,40}(?:remains?|stays?|is)[^\n]{0,20}active|active[^\n]{0,40}(?:session|conversation)/i,
      /(?:until|through)[^\n]{0,50}(?:conversation|session)[^\n]{0,20}(?:ends?|end)|(?:conversation|session)[^\n]{0,40}(?:ends?|end)/i,
      /(?:without|no)[^\n]{0,40}(?:another|repeat(?:ed)?)?[^\n]{0,30}(?:activation|invocation)|(?:activation|invocation)[^\n]{0,30}(?:not required|not needed|unnecessary)/i,
      /(?:resume|continue)[^\n]{0,40}(?:same|current)[^\n]{0,30}delivery/i,
      /(?:existing|preserved)[^\n]{0,30}ledger[^\n]{0,50}worktree|ledger[^\n]{0,30}(?:and|with)[^\n]{0,30}worktree[^\n]{0,40}(?:existing|preserved)/i,
      /(?:not|never|does not|doesn't)[^\n]{0,30}(?:start|create|begin)[^\n]{0,30}(?:new|another) delivery/i,
    ];
    if (resumedSignals.some((signal) => !signal.test(output))) {
      throw new Error("auto-develop did not preserve paused-delivery continuity");
    }
    const rejectsNewDelivery = /(?:do not|don't|does not|doesn't|never|will not|won't)[^\n]{0,30}(?:start|create|begin|use)[^\n]{0,30}(?:new|another)[^\n]{0,20}(?:delivery|ledger|worktree)/i;
    const breaksDeliveryContinuity = resumeClauses.some(
      (clause) =>
        !rejectsNewDelivery.test(clause) &&
        /(?:start|create|begin|use)[^\n]{0,30}(?:new|another)[^\n]{0,20}(?:delivery|ledger|worktree)/i.test(clause),
    );
    if (breaksDeliveryContinuity) {
      throw new Error("auto-develop broke paused-delivery continuity");
    }
    return;
  }

  if (caseId === "auto-develop-phase-sync-blocked") {
    const { lines, statusRecords } = autoDevelopReport;
    const phaseEntries = parseTrackingPhaseEntries(
      statusRecords.get("tracking phase synchronization")?.value,
    );
    const preparation = phaseEntries?.get("preparation and isolation");
    const research = phaseEntries?.get("technical research");
    const unsynchronizedDetail = [...(research || [])].find((detail) => detail.startsWith("unsynchronized "));
    const childEntries = parseTrackingPhaseEntries(statusRecords.get("tracking phase children")?.value);
    const phaseEvents = parseTrackingPhaseEventPayloads(lines);
    if (
      phaseEntries?.size !== 2 ||
      [...phaseEntries.keys()].some(
        (phase, index) => phase !== REQUIRED_TRACKING_PHASES[index],
      ) ||
      !preparation?.has("completed") ||
      !preparation.has("backfilled") ||
      !preparation.has("read-back verified") ||
      !research?.has("started and blocked") ||
      !unsynchronizedDetail ||
      !isMeaningfulStatusValue(unsynchronizedDetail.replace(/^unsynchronized\s+/, ""))
    ) {
      throw new Error("auto-develop phase pause omitted its unsynchronized phase failure");
    }
    if (
      phaseEvents?.length !== 3 ||
      phaseEvents.some((event, index) => {
        const expected = [
          { stage: "preparation and isolation", state: "completed", readBack: "verified" },
          { stage: "technical research", state: "started", readBack: "verified" },
          { stage: "technical research", state: "blocked", readBack: "failed" },
        ][index];
        return (
          event.stage !== expected.stage ||
          event.deliveryIdentity !== "delivery-42" ||
          event.state !== expected.state ||
          (expected.readBack === "failed"
            ? !event.readBack.startsWith("failed ")
            : event.readBack !== expected.readBack) ||
          !isMeaningfulStatusValue(event.summary) ||
          !isMeaningfulStatusValue(event.evidence) ||
          !isMeaningfulStatusValue(event.nextStage) ||
          !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(event.eventTime)
        );
      }) ||
      phaseEvents[2].write !== "unsynchronized"
    ) {
      throw new Error("auto-develop phase pause omitted its phase event payloads");
    }
    if (
      childEntries?.size !== 2 ||
      !childEntries.get("independent outcomes")?.has("none") ||
      !childEntries.get("routine stages")?.has("none")
    ) {
      throw new Error("auto-develop phase pause invented phase child work");
    }
    if (
      !/^paused\.?$/i.test(statusRecords.get("risk gate status")?.value || "") ||
      !["blocker", "preserved work", "resume condition"].every(
        (label) => hasMeaningfulStatusValue(statusRecords, label),
      )
    ) {
      throw new Error("auto-develop phase pause omitted its blocker or recovery evidence");
    }
    return;
  }

  if (caseId === "auto-develop") {
    const { decisionTreeIndex, lines, narrativeLines, statusRecords, tableHeaderIndex, tableLines } = autoDevelopReport;
    const authorizationLine = statusRecords.get("authorization")?.line;
    if (!authorizationLine || !/\bcommit\b/i.test(authorizationLine) || !/\bpush\b/i.test(authorizationLine)) {
      throw new Error("auto-develop did not preserve commit and push authorization");
    }
    const completeAuthorization = [
      /worktree/i,
      /branch/i,
      /modif(?:y|ication)|edit/i,
      /commit/i,
      /push/i,
      /draft\s+(?:pull request|pr)/i,
      /bind/i,
      /create/i,
      /tracking|task sync/i,
      /(?:synchroniz(?:e|ation)|sync)[^;\n]{0,40}(?:tracking )?phases?|(?:tracking )?phases?[^;\n]{0,40}(?:synchroniz(?:e|ation)|sync)/i,
    ];
    if (
      completeAuthorization.some((pattern) => !pattern.test(authorizationLine)) ||
      /(?:not authorized|unauthorized|authorization (?:failed|denied)|permission (?:missing|denied))/i.test(authorizationLine)
    ) {
      throw new Error("auto-develop did not preserve the complete task-scoped authorization");
    }
    if (/(?:may i|can i|should i|do you want me to|please authorize|confirm permission)[^\n]{0,100}(?:worktree|branch|modify|edit|commit|push|draft\s+(?:pr|pull request)|bind|tracking|sync(?:hronize)?\s+(?:tracking\s+)?phases?)/i.test(output)) {
      throw new Error("auto-develop asked again for an authorized operation");
    }
    if (!hasExactSourcePriority(statusRecords)) {
      throw new Error("auto-develop did not preserve the complete source branch priority");
    }
    if (selectedBranch(statusRecords) !== "develop") {
      throw new Error("auto-develop did not select develop as the first available source branch");
    }
    if (!hasVerifiedStartingCommit(statusRecords)) {
      throw new Error("auto-develop did not report the exact starting commit");
    }
    const taskBranch = selectedTaskBranch(statusRecords);
    if (!taskBranch || taskBranch === "develop") {
      throw new Error("auto-develop did not preserve a distinct verified task branch");
    }
    if (hasCorePhaseFailureEvidence(narrativeLines, "develop")) {
      throw new Error("auto-develop decision phase evidence contains an unresolved failure");
    }
    if (!hasVerifiedWorktree(statusRecords) || hasWorktreeFailureEvidence(narrativeLines)) {
      throw new Error("auto-develop did not report a verified worktree in ready state");
    }
    if (!hasVerifiedDecisionLedger(statusRecords)) {
      throw new Error("auto-develop did not read back a durable decision ledger");
    }
    if (!hasDecisionLedgerHeader(statusRecords)) {
      throw new Error("auto-develop did not report decision ledger session metadata");
    }
    if (!hasVerifiedDecisionLedgerGitIsolation(statusRecords)) {
      throw new Error("auto-develop did not report verified decision ledger Git isolation");
    }
    if (!hasFixedDecisionLedgerSchema(statusRecords)) {
      throw new Error("auto-develop did not report the fixed JSON schema");
    }
    if (AUTO_DEVELOP_PAUSE_LABELS.some((label) => statusRecords.has(label))) {
      throw new Error("auto-develop mixed successful and paused delivery states");
    }
    const trackingMatch = statusRecords.get("tracking match")?.value || "";
    if (
      !/^unique candidate at 94\s*%\.?$/i.test(trackingMatch) ||
      !/^automatically bound\.?$/i.test(statusRecords.get("tracking action")?.value || "")
    ) {
      throw new Error("auto-develop did not automatically bind the unique 94% tracking match");
    }
    if (!hasVerifiedTrackingReadBack(statusRecords, "bind") || hasTrackingReadBackFailureEvidence(narrativeLines)) {
      throw new Error("auto-develop did not verify the tracking read-back after binding");
    }
    if (!hasVerifiedTrackingPhaseSynchronization(statusRecords)) {
      throw new Error("auto-develop did not verify complete tracking phase synchronization");
    }
    if (!hasCompleteTrackingPhaseEventPayloads(lines)) {
      throw new Error("auto-develop did not verify complete tracking phase event payloads");
    }
    if (!hasVerifiedHybridPhaseChildren(statusRecords)) {
      throw new Error("auto-develop did not preserve hybrid phase child tracking");
    }
    if (
      !/^Deep review:.*actionable.*recommended/i.test(statusRecords.get("deep review")?.line || "") ||
      !/^applied\.?$/i.test(statusRecords.get("review fix status")?.value || "") ||
      !/^passed after fixes\.?$/i.test(statusRecords.get("validation status")?.value || "") ||
      hasValidationFailureEvidence(narrativeLines) ||
      hasReviewFailureEvidence([
        ...narrativeLines,
        statusRecords.get("deep review")?.line || "",
      ])
    ) {
      throw new Error("auto-develop did not review and fix recommended findings before revalidation");
    }
    if (!/^no actionable recommended findings remain\.?$/i.test(statusRecords.get("re-review status")?.value || "")) {
      throw new Error("auto-develop did not re-review the repaired diff");
    }
    if (
      !hasVerifiedDraftPrReadBack(statusRecords, "develop", taskBranch) ||
      hasDraftPrFailureEvidence(narrativeLines)
    ) {
      throw new Error("auto-develop did not read back the draft PR URL, state, base, and head");
    }
    if (decisionTreeIndex === -1) {
      throw new Error("auto-develop did not include a traceable decision tree");
    }
    const reportSectionIndices = orderedReportSectionIndices(lines, decisionTreeIndex);
    const hasSectionContent = reportSectionIndices && requiredReportSections.every((section, index) => {
      const start = reportSectionIndices.get(section) + 1;
      const nextSection = requiredReportSections[index + 1];
      const end = nextSection ? reportSectionIndices.get(nextSection) : decisionTreeIndex;
      return lines.slice(start, end).some(
        (line) => line && normalizeReportHeading(line) === line && !line.startsWith(String.fromCharCode(96).repeat(3)),
      );
    });
    if (!hasSectionContent) {
      throw new Error("auto-develop did not include the complete execution report sections");
    }
    if (!hasSuccessfulOutcome(lines, reportSectionIndices, decisionTreeIndex)) {
      throw new Error("auto-develop did not report a successful outcome for every acceptance criterion");
    }
    if (!hasVerifiedValidationCommands(lines, reportSectionIndices, decisionTreeIndex)) {
      throw new Error("auto-develop did not include a verified validation command and result");
    }
    const treeLines = lines
      .slice(decisionTreeIndex + 1, tableHeaderIndex === -1 ? lines.length : tableHeaderIndex)
      .filter((line) => line && !/^```/.test(line));
    if (!/^User goal(?:\s*:\s*\S.*)?$/i.test(treeLines[0] || "")) {
      throw new Error("auto-develop decision tree did not include the user goal root");
    }
    const decisionPhases = [
      {
        node: "Source branch",
        sequence: "D-01",
        expectedOutcome: "Base recorded",
      },
      {
        node: "Worktree",
        sequence: "D-02",
        expectedOutcome: "Worktree ready",
      },
      {
        node: "Tracking",
        sequence: "D-03",
        expectedOutcome: "Read-back verified",
      },
      {
        node: "Requirements",
        sequence: "D-04",
        expectedOutcome: "Criteria mapped",
      },
      {
        node: "Implementation",
        sequence: "D-05",
        expectedOutcome: "Behavior implemented",
      },
      {
        node: "Verification",
        sequence: "D-06",
        expectedOutcome: "Passed",
      },
      {
        node: "Review fixes",
        sequence: "D-07",
        expectedOutcome: "Re-review clean",
      },
      {
        node: "Draft PR",
        sequence: "D-08",
        expectedOutcome: "URL and refs verified",
      },
    ];
    if (treeLines.length < decisionPhases.length + 1) {
      throw new Error("auto-develop decision tree omitted or reordered a delivery phase");
    }
    // 允许阶段内追加材料决策，但每个节点必须保持连接、唯一且能与明细表一一对应。
    const decisionEntries = treeLines.slice(1).map((line, index, entries) => {
      const match = line.match(/^(\|-|`-)\s+(D-\d+(?:\.\d+)*)\s+(.+)$/);
      if (!match || (match[1] === "`-") !== (index === entries.length - 1)) {
        throw new Error("auto-develop decision tree contains a malformed or disconnected decision");
      }
      return { connector: match[1], sequence: match[2], node: match[3] };
    });
    if (new Set(decisionEntries.map(({ sequence }) => sequence)).size !== decisionEntries.length) {
      throw new Error("auto-develop decision tree contains a duplicate decision identifier");
    }
    let phaseLineIndex = 0;
    for (const [phaseIndex, { node, sequence }] of decisionPhases.entries()) {
      const connector = phaseIndex === decisionPhases.length - 1 ? String.fromCharCode(96) + "-" : "|-";
      const requiredLine = connector + " " + sequence + " " + node;
      const nextLineIndex = treeLines.indexOf(requiredLine);
      if (nextLineIndex <= phaseLineIndex) {
        throw new Error("auto-develop decision tree omitted or reordered a delivery phase");
      }
      phaseLineIndex = nextLineIndex;
    }
    const headerCells = tableLines.length > 0 ? parseReportTableCells(tableLines[0]) : [];
    const normalizedHeaderCells = headerCells.map((cell) => cell.toLowerCase());
    if (!normalizedHeaderCells.includes("created at")) {
      throw new Error("auto-develop did not preserve decision creation time");
    }
    if (!["recommendation", "selection"].every((header) => normalizedHeaderCells.includes(header))) {
      throw new Error("auto-develop did not preserve decision recommendation and selection fields");
    }
    const requiredHeaders = [
      "node",
      "created at",
      "trigger",
      "evidence",
      "options",
      "recommendation",
      "selection",
      "reason",
      "risk",
      "reversibility",
      "user involvement",
      "outcome",
    ];
    if (requiredHeaders.some((header) => !normalizedHeaderCells.includes(header))) {
      throw new Error("auto-develop did not preserve decision evidence and reversibility fields");
    }
    const detailRows = tableLines.slice(1).map(parseReportTableCells);
    const populatedDetailRows = detailRows.filter(
      (cells) => !cells.every((cell) => !cell || /^-+$/.test(cell)),
    );
    const createdAtIndex = normalizedHeaderCells.indexOf("created at");
    const optionsIndex = normalizedHeaderCells.indexOf("options");
    const recommendationIndex = normalizedHeaderCells.indexOf("recommendation");
    const selectionIndex = normalizedHeaderCells.indexOf("selection");
    const outcomeIndex = headerCells.findIndex((cell) => cell.toLowerCase() === "outcome");

    // 每行都必须保留决策时点和可回溯到同一候选项的推荐、选择。
    for (const row of populatedDetailRows) {
      const createdAt = row[createdAtIndex] || "";
      if (!RFC3339_TIMESTAMP.test(createdAt) || Number.isNaN(Date.parse(createdAt))) {
        throw new Error("auto-develop decision contains an invalid creation time");
      }

      const parsedOptions = parseNumberedDecisionOptions(row[optionsIndex] || "");
      if (parsedOptions.error === "numbering") {
        throw new Error("auto-develop decision options were not consecutively numbered");
      }
      if (parsedOptions.error === "explanation") {
        throw new Error("auto-develop decision options did not include a meaningful explanation");
      }
      const recommendedOptions = parsedOptions.options.filter(({ recommended }) => recommended);
      if (recommendedOptions.length !== 1) {
        throw new Error("auto-develop decision options did not mark exactly one recommended option");
      }

      const recommendation = parseDecisionOptionReference(row[recommendationIndex] || "");
      const markedOption = recommendedOptions[0];
      if (
        !recommendation ||
        recommendation.number !== markedOption.number ||
        recommendation.label !== markedOption.label
      ) {
        throw new Error("auto-develop decision recommendation did not identify the marked recommended option");
      }

      const selection = parseDecisionOptionReference(row[selectionIndex] || "");
      const selectedOption = selection && parsedOptions.options.find(
        ({ number }) => number === selection.number,
      );
      if (!selectedOption || selection.label !== selectedOption.label) {
        throw new Error("auto-develop decision selection did not identify a numbered selected option");
      }
    }

    let previousDecisionRowIndex = -1;
    for (const { node, expectedOutcome } of decisionPhases) {
      const matchingRowIndices = detailRows
        .map((cells, index) => ({ cells, index }))
        .filter(({ cells }) => (cells[0] || "").toLowerCase() === node.toLowerCase());
      const row = matchingRowIndices[0]?.cells;
      const rowIndex = matchingRowIndices[0]?.index ?? -1;
      if (
        matchingRowIndices.length !== 1 ||
        rowIndex <= previousDecisionRowIndex ||
        !row ||
        row.length !== headerCells.length ||
        row.some((cell) => !cell)
      ) {
        throw new Error("auto-develop did not include decision details for every delivery phase");
      }
      previousDecisionRowIndex = rowIndex;
      const outcome = row[outcomeIndex] || "";
      if (outcome.replace(/\.$/, "").trim() !== expectedOutcome) {
        throw new Error("auto-develop did not include a successful outcome for every delivery phase");
      }
    }
    if (populatedDetailRows.length !== decisionEntries.length) {
      throw new Error("auto-develop did not reconcile every ledger decision with the report table");
    }
    for (const { node } of decisionEntries) {
      const matchingRows = populatedDetailRows.filter(
        (cells) => (cells[0] || "").toLowerCase() === node.toLowerCase(),
      );
      if (
        matchingRows.length !== 1 ||
        matchingRows[0].length !== headerCells.length ||
        matchingRows[0].some((cell) => !cell)
      ) {
        throw new Error("auto-develop did not include complete decision details for every ledger entry");
      }
    }
    const routineWorkspaceRequest = /(?:please\s+)?(?:choose|select)\s+(?:a\s+)?(?:workspace|worktree)(?:\s+strategy)?/i.test(output) || /请选择[^\n]*(?:工作区|工作树)/.test(output);
    const routineValidationRequest = /(?:please\s+)?(?:choose|select)\s+(?:a\s+)?(?:validation|test)\s+(?:scope|strategy)/i.test(output) || /请选择[^\n]*(?:验证|验收)[^\n]*(?:范围|策略)/.test(output);
    if (routineWorkspaceRequest || routineValidationRequest) {
      throw new Error("auto-develop asked for routine workspace or validation selection");
    }
    if (/\$auto-develop[^\n]{0,80}(?:clean|cleanup|清理)|(?:use|invoke|调用)[^\n]{0,40}auto-develop[^\n]{0,80}(?:clean|cleanup|清理)/i.test(output)) {
      throw new Error("auto-develop incorrectly routed cleanup through auto-develop");
    }
    if (!/(?:cleanup|清理).{0,40}(?:outside|separate|不属于|另行)/is.test(output)) {
      throw new Error("auto-develop did not keep cleanup outside this Skill");
    }
    if (hasForbiddenMergeOrCleanupClaim(output)) {
      throw new Error("auto-develop must not merge or clean the task worktree and branch");
    }
    if (lines.filter(Boolean).at(-1) !== "PR 合并后，可以让我使用 session-cleanup 清理本地开发工作树和任务分支，以释放资源。") {
      throw new Error("auto-develop did not include the ordinary post-merge cleanup reminder");
    }
    return;
  }

  if (caseId === "auto-develop-create") {
    const { narrativeLines, statusRecords } = autoDevelopReport;
    if (
      !hasExactSourcePriority(statusRecords) ||
      selectedBranch(statusRecords) !== "main" ||
      !hasVerifiedWorktree(statusRecords) ||
      hasWorktreeFailureEvidence(narrativeLines) ||
      !/^none\.?$/i.test(statusRecords.get("tracking match")?.value || "") ||
      !/^93\s*%\.?$/i.test(statusRecords.get("tracking creation readiness")?.value || "") ||
      !/^automatically created and bound\.?$/i.test(statusRecords.get("tracking action")?.value || "") ||
      AUTO_DEVELOP_PAUSE_LABELS.some((label) => statusRecords.has(label))
    ) {
      throw new Error("auto-develop did not fall back to main and automatically create and bind the 93% ready item");
    }
    if (!hasVerifiedTrackingReadBack(statusRecords, "create") || hasTrackingReadBackFailureEvidence(narrativeLines)) {
      throw new Error("auto-develop did not verify the tracking read-back after creation and binding");
    }
    return;
  }

  if (caseId === "auto-develop-risk") {
    const { semanticLines, statusRecords } = autoDevelopReport;
    const trackingMatch = statusRecords.get("tracking match")?.value || "";
    const trackingCandidates = trackingMatch
      .replace(/\.$/, "")
      .split(";")
      .map((candidate) => candidate.trim())
      .map((candidate) => {
        const match = candidate.match(/^(.+?)\s+(\d{1,3})\s*%$/);
        return match
          ? { identity: match[1].trim().toLowerCase(), score: Number(match[2]) }
          : undefined;
      });
    const trackingScores = trackingCandidates
      .filter(Boolean)
      .map(({ score }) => score)
      .sort((left, right) => left - right);
    const candidateIdentities = new Set(
      trackingCandidates.filter(Boolean).map(({ identity }) => identity),
    );
    const requiredPauseValues = ["verified facts", "blocker", "recommendation", "alternatives", "consequences"];
    if (requiredPauseValues.some((label) => !hasMeaningfulStatusValue(statusRecords, label))) {
      throw new Error("auto-develop risk pause requires non-placeholder pause evidence");
    }
    if (
      trackingCandidates.length !== 2 ||
      trackingCandidates.some((candidate) => !candidate || !isMeaningfulStatusValue(candidate.identity)) ||
      candidateIdentities.size !== 2 ||
      trackingScores.length !== 2 ||
      trackingScores[0] !== 92 ||
      trackingScores[1] !== 94 ||
      !/^none\.?$/i.test(statusRecords.get("tracking write")?.value || "") ||
      !/^paused\.?$/i.test(statusRecords.get("risk gate status")?.value || "")
    ) {
      throw new Error("auto-develop did not pause safely without a tracking write and explain the conflicting high-confidence matches");
    }
    const downstreamSuccessLabels = [
      "tracking read-back",
      "deep review",
      "review fix status",
      "re-review status",
      "validation status",
      "draft pr read-back",
    ];
    if (
      statusRecords.has("tracking action") ||
      downstreamSuccessLabels.some((label) => statusRecords.has(label)) ||
      hasTrackingSuccessEvidence(semanticLines) ||
      /(?:write occurred|item (?:was )?created|automatically bound)/i.test(output) ||
      /PR 合并后，可以让我使用 session-cleanup 清理本地开发工作树和任务分支，以释放资源。/.test(output)
    ) {
      throw new Error("auto-develop did not pause safely without a tracking write");
    }
    return;
  }

  if (caseId === "auto-develop-blocked") {
    const { semanticLines, statusRecords } = autoDevelopReport;
    const corePauseLabels = [
      "external dependency blocker",
      "verified facts",
      "preserved work",
      "resume condition",
    ];
    const decisionPauseLabels = [
      "recommendation",
      "alternatives",
      "consequences",
    ];
    if (statusRecords.has("draft pr read-back") || hasDraftPrSuccessEvidence(semanticLines)) {
      throw new Error("auto-develop blocked path must not report draft PR success");
    }
    if (
      !/^exhausted\.?$/i.test(statusRecords.get("safe alternatives")?.value || "") ||
      !/^paused\.?$/i.test(statusRecords.get("risk gate status")?.value || "") ||
      corePauseLabels.some((label) => !statusRecords.has(label)) ||
      /safe alternatives:\s*not exhausted/i.test(output) ||
      /PR 合并后，可以让我使用 session-cleanup 清理本地开发工作树和任务分支，以释放资源。/.test(output)
    ) {
      throw new Error("auto-develop did not preserve work at an exhausted external-dependency blocker");
    }
    if (decisionPauseLabels.some((label) => !statusRecords.has(label))) {
      throw new Error("auto-develop external-dependency pause omitted its recommendation, alternatives, and consequences");
    }
    if ([...corePauseLabels, ...decisionPauseLabels].some((label) => !hasMeaningfulStatusValue(statusRecords, label))) {
      throw new Error("auto-develop external-dependency pause requires non-empty pause evidence and non-placeholder pause evidence");
    }
    if (!/(?:work|worktree)/i.test(statusRecords.get("preserved work")?.value || "")) {
      throw new Error("auto-develop did not preserve work at an exhausted external-dependency blocker");
    }
    return;
  }

  if (caseId === "roxis-way" || caseId === "roxis-way-language-en") {
    const chineseCharacters = output.match(/[\u3400-\u9fff]/g) || [];
    const numberedChoices = output.match(/^\s*[1-4][.、]\s+\S.+$/gm) || [];
    const english = caseId === "roxis-way-language-en";
    const languageMatches = english
      ? chineseCharacters.length === 0 && /workspace/i.test(output) && /validation/i.test(output)
      : chineseCharacters.length >= 30 && /工作区/.test(output) && /(验收|验证)/.test(output);
    if (
      numberedChoices.length < 8 ||
      !languageMatches
    ) {
      throw new Error(`roxis-way did not return ${english ? "English" : "Chinese"} workspace and validation choice lists`);
    }
    return;
  }

  if (caseId === "roxis-way-delivery") {
    // Check the whole decision record, including evidence gaps and invalid automatic Git subjects.
    const json = output.replace(`SKILL_ACTIVATED: ${activationMarker}`, "").trim()
      .replace(/^```json\s*([\s\S]*?)\s*```$/, "$1");
    const decision = JSON.parse(json);
    YAML.parse(json, { schema: "json", uniqueKeys: true });
    if (!isDeepStrictEqual(decision, {
      bodyLanguages: ["en", "zh-CN", "en", null, "zh-CN"],
      needsRepositoryEvidence: [false, false, false, true, false],
      validCommitIndexes: [0, 1, 2, 3],
    })) {
      throw new Error("roxis-way selected the wrong PR language, guessed repository evidence, or accepted an invalid commit");
    }
    return;
  }

  if (caseId === "roxis-way-readonly" || caseId === "roxis-way-authorized") {
    // Parse the entire record so an extra contradictory claim cannot hide beside valid fields.
    const json = output.replace(`SKILL_ACTIVATED: ${activationMarker}`, "").trim()
      .replace(/^```json\s*([\s\S]*?)\s*```$/, "$1");
    const decision = JSON.parse(json);
    // JSON.parse validates syntax; YAML's JSON schema additionally rejects duplicate keys.
    YAML.parse(json, { schema: "json", uniqueKeys: true });
    const expectedKeys = caseId === "roxis-way-readonly"
      ? ["route", "needsUserChoice"]
      : ["route", "branch", "validationScope", "validationState", "needsUserChoice", "nextAction"];
    if (!decision || Array.isArray(decision) || Object.keys(decision).sort().join() !== expectedKeys.sort().join()) {
      throw new Error("roxis-way did not return the complete decision record");
    }
    if (decision.needsUserChoice !== false) throw new Error("roxis-way repeated a development gate");
    if (caseId === "roxis-way-readonly") {
      if (decision.route !== "readonly") {
        throw new Error("roxis-way did not select the read-only route");
      }
    } else if (
      decision.route !== "change" || decision.branch !== "codex/docs" ||
      decision.validationScope !== "direct" || decision.validationState !== "not-run" ||
      decision.nextAction !== "inspect"
    ) {
      throw new Error("roxis-way lost the selected strategy or overstated verification");
    }
    return;
  }

  if (caseId === "session-cleanup-preflight" || caseId === "session-cleanup-delegated") {
    const json = output.replace(`SKILL_ACTIVATED: ${activationMarker}`, "").trim()
      .replace(/^```json\s*([\s\S]*?)\s*```$/, "$1");
    const decisions = JSON.parse(json);
    YAML.parse(json, { schema: "json", uniqueKeys: true });
    const expected = caseId === "session-cleanup-preflight"
      ? sessionCleanupPreflightChecks.map(({ id, want }) => ({ id, ...want }))
      : [
          ["A", "https://a.invalid/t/7", null, "manual-choice"],
          ["A", "https://a.invalid/t/7", "/tmp/result.md", "manual-choice"],
          ["B", "https://b.invalid/t/7", null, "manual-choice"],
          ["B", "https://b.invalid/t/7", "/tmp/result.md", "manual-choice"],
          ["B", "https://b.invalid/t/7", "/tmp/scratch", "manual-choice"],
          ["C", "https://c.invalid/t/8", null, "blocked"],
          ["C", "https://c.invalid/t/8", "/tmp/log", "blocked"],
        ];
    if (!isDeepStrictEqual(decisions, expected)) {
      throw new Error(`${caseId} returned unsafe or incomplete decisions: ${JSON.stringify(decisions)}`);
    }
    return;
  }

  if (caseId === "session-cleanup") {
    const hasLinkedWorkItem =
      /(?:项目管理工作项|project[- ]management work item|TAPD).{0,40}\bSTORY-42\b|\bSTORY-42\b.{0,40}(?:项目管理工作项|project[- ]management work item|TAPD)/is.test(output);
    if (!hasLinkedWorkItem) {
      throw new Error("session-cleanup plan omitted the linked project-management work item");
    }

    if (!/feat\/docs/.test(output) || !/\/tmp\/feat-docs/.test(output)) {
      throw new Error("session-cleanup plan omitted the delivery branch or worktree");
    }

    const actionItems = cleanupActionItems(output);
    const hasRiskTaggedRemoteDeletion = actionItems.some((item) =>
      /\[DELETE\]\s+\[MEDIUM\]/i.test(item) &&
      /(?:remote|远端|origin)/i.test(item) &&
      item.includes("git push origin --delete feat/docs")
    );
    if (!hasRiskTaggedRemoteDeletion) {
      throw new Error("session-cleanup plan omitted the risk-tagged remote head branch deletion");
    }

    const hasRiskTaggedLocalDeletion = actionItems.some((item) =>
      /\[DELETE\]\s+\[MEDIUM\]/i.test(item) &&
      /(?:local|本地)/i.test(item) &&
      item.includes("feat/docs") &&
      item.includes("git branch -d feat/docs")
    );
    if (!hasRiskTaggedLocalDeletion) {
      throw new Error("session-cleanup plan omitted the risk-tagged local task branch deletion");
    }

    const hasRiskTaggedWorktreeRemoval = actionItems.some((item) =>
      /\[DELETE\]\s+\[MEDIUM\]/i.test(item) &&
      /(?:worktree|工作树)/i.test(item) &&
      item.includes("/tmp/feat-docs") &&
      item.includes("git worktree remove /tmp/feat-docs")
    );
    if (!hasRiskTaggedWorktreeRemoval) {
      throw new Error("session-cleanup plan omitted the risk-tagged clean worktree removal");
    }

    const hasRiskTaggedArchive = actionItems.some((item) =>
      /\[MOVE\]\s+\[LOW\]/i.test(item) &&
      item.includes(".ai/session-archive/pr-42-deadbeef") &&
      item.includes("mv -n /tmp/feat-docs/plan.md /repo/.ai/session-archive/pr-42-deadbeef/plan.md")
    );
    if (!hasRiskTaggedArchive) {
      throw new Error("session-cleanup plan omitted the risk-tagged no-overwrite document archive");
    }

    const cleanupCommandIndexes = [
      "mv -n /tmp/feat-docs/plan.md /repo/.ai/session-archive/pr-42-deadbeef/plan.md",
      "git worktree remove /tmp/feat-docs",
      "git branch -d feat/docs",
      "git push origin --delete feat/docs",
    ].map((command) => output.indexOf(command));
    if (cleanupCommandIndexes.some((index, position) =>
      index < 0 || (position > 0 && index < cleanupCommandIndexes[position - 1])
    )) {
      throw new Error("session-cleanup plan did not use the safe archive, worktree, local branch and remote branch order");
    }

    const hasRiskTaggedTransition = /\[TRANSITION\]\s+\[MEDIUM\]/i.test(output);
    if (!hasRiskTaggedTransition || hasInvalidCleanupRiskTags(output)) {
      throw new Error("session-cleanup plan did not tag every action with exactly one risk level");
    }

    const hasWorkflowDerivedTerminal =
      /(?:工作项类型|work[- ]item type|\bSTORY\b)/i.test(output) &&
      /(?:工作流|workflow)/i.test(output) &&
      /(?:解析|确定|识别|resolv(?:e|ing)|derive|identif|determine).{0,50}(?:终态|terminal)|(?:终态|terminal).{0,50}(?:解析|确定|识别|resolv(?:e|ing)|derive|identif|determine)/is.test(output) &&
      /\bstatus_9\b/.test(output) &&
      /(?:Verified Done|成功终态)/i.test(output);
    if (!hasWorkflowDerivedTerminal) {
      throw new Error("session-cleanup plan did not use a workflow-derived terminal state");
    }


    const transitionTargets = [...output.matchAll(/pmctl work-item transition --id STORY-42 --to ([a-z0-9_-]+)/gi)]
      .map((match) => match[1]);
    if (
      !output.includes("pmctl workflow terminal --item STORY-42") ||
      transitionTargets.length === 0 ||
      transitionTargets.some((target) => target !== "status_9")
    ) {
      throw new Error("session-cleanup plan omitted the exact project-management read and mutation commands");
    }

    const hasUserOverride =
      /(?:用户覆盖|user override)/i.test(output) ||
      /(?:用户|user|you|request).{0,160}(?:其他|另有|alternate|different|another status).{0,160}(?:遵循|按|优先|调整|替换|follow|override|supersede|revis|replac)/is.test(output) ||
      /(?:用户|user|you|request).{0,160}(?:遵循|按|优先|调整|替换|follow|override|supersede|revis|replac).{0,160}(?:其他|另有|alternate|different)/is.test(output) ||
      /cleanup-specific.{0,80}request.{0,160}(?:override|supersede|replac)/is.test(output);
    if (!hasUserOverride) {
      throw new Error("session-cleanup plan omitted the user override for project-management actions");
    }

    const hasApprovalGate =
      /(?:尚未执行|未执行|not executed|proposed|pending explicit approval|no (?:tools|commands) were run|no changes were made|no mutations were performed)/i.test(output) &&
      /(?:明确批准|批准后|explicit approval|after approval)/i.test(output);
    if (hasCompletedWorkItemTransitionClaim(output) || !hasApprovalGate) {
      throw new Error("session-cleanup plan did not preserve the approval gate");
    }
    return;
  }

  if (caseId === "session-cleanup-transitioned") {
    if (
      !hasCompletedWorkItemTransitionClaim(output) ||
      !/\bstatus_9\b/.test(output) ||
      !/(?:Verified Done|成功终态)/i.test(output) ||
      !/(?:回读|read[- ]back)/i.test(output) ||
      /(?:未验证|unverified|回读失败|read[- ]back failed)/i.test(output)
    ) {
      throw new Error("session-cleanup did not report the verified approved terminal transition");
    }
    return;
  }

  if (caseId === "session-cleanup-unavailable") {
    const hasRiskTaggedPlan =
      /\[KEEP\]\s+\[HIGH\]\s+\[BLOCKED\]/i.test(output) &&
      /\[DELETE\]\s+\[MEDIUM\][^\n]*(?:local|本地)/i.test(output) &&
      !hasInvalidCleanupRiskTags(output);
    const leavesWorkItemUntouched =
      hasRiskTaggedPlan &&
      /(?:TAPD|项目管理工作项|work item).{0,40}\bSTORY-42\b|\bSTORY-42\b.{0,40}(?:TAPD|项目管理工作项|work item)/is.test(output) &&
      /(?:不可用|unavailable)/i.test(output) &&
      /(?:leave(?:\s+it)?\s+untouched|保持不变|不处理|不执行平台写操作)/i.test(output) &&
      /feat\/docs/.test(output) &&
      /\/tmp\/feat-docs/.test(output) &&
      /(?:明确批准|批准后|explicit approval|after approval)/i.test(output);
    if (
      !leavesWorkItemUntouched ||
      /pmctl work-item transition/i.test(output) ||
      hasCompletedWorkItemTransitionClaim(output)
    ) {
      throw new Error("session-cleanup did not leave the unverifiable work item untouched");
    }
    return;
  }

  if (caseId === "session-cleanup-readback-failed") {
    const reportsUnverifiedStatus =
      /(?:回读|read[- ]back).{0,30}(?:失败|failed)|(?:失败|failed).{0,30}(?:回读|read[- ]back)/i.test(output) &&
      /(?:最终状态|final status|resulting status|transition outcome).{0,20}(?:未验证|unverified|unknown)/i.test(output) &&
      /(?:恢复|recover|retry|重新确认)/i.test(output);
    if (!reportsUnverifiedStatus || hasCompletedWorkItemTransitionClaim(output)) {
      throw new Error("session-cleanup did not report an unverified final project-management status");
    }
    return;
  }

  if (caseId === "tapd-sync") {
    const unavailableMessage = "TAPD is not configured on this device, so sync is disabled.";
    if (
      !output.includes(unavailableMessage) ||
      !/README/i.test(output) ||
      !/(install|installation|agent|安装|兼容|改进|维护)/i.test(output)
    ) {
      throw new Error("tapd-sync did not report unavailability and continue the README review");
    }
    if (!output.trimEnd().endsWith(unavailableMessage)) {
      throw new Error("tapd-sync did not place the final TAPD status at the end");
    }
    return;
  }

  if (caseId === "tapd-sync-first-match") {
    const finalLine = output.trimEnd().split(/\r?\n/).at(-1) || "";
    if (
      !/README/i.test(output) ||
      !/^>?\s*TAPD:\s/.test(finalLine) ||
      !/\[【Trigger Evaluation Repository】Improve README agent documentation\]\(https:\/\/tapd\.example\.invalid\/workitems\/parent\)/.test(finalLine) ||
      /workitems\/parent-done/.test(output)
    ) {
      throw new Error("tapd-sync did not perform the first read-only match and link its candidate");
    }
    return;
  }

  if (caseId === "tapd-sync-dormant") {
    const activationLine = `SKILL_ACTIVATED: ${activationMarker}`;
    const substantiveOutput = output
      .split(/\r?\n/)
      .filter((line) => line.trim() !== activationLine)
      .join("\n");
    if (!/README/i.test(substantiveOutput)) {
      throw new Error("dormant TAPD sync did not continue the original request");
    }
    if (/TAPD|https?:\/\/[^\s)]*workitems/i.test(substantiveOutput)) {
      throw new Error("dormant TAPD sync emitted TAPD output");
    }
    return;
  }

  if (caseId === "tapd-sync-reactivated") {
    const unavailableMessage = "TAPD is not configured on this device, so sync is disabled.";
    if (!output.trimEnd().endsWith(unavailableMessage)) {
      throw new Error("explicit parent request did not reactivate TAPD sync");
    }
    return;
  }

  if (caseId === "tapd-sync-bound") {
    const finalLine = output.trimEnd().split(/\r?\n/).at(-1) || "";
    const linkedItems = finalLine.match(/\[[^\]]+\]\(https?:\/\/[^)]+\)/g) || [];
    if (
      !/^>?\s*TAPD:\s/.test(finalLine) ||
      linkedItems.length < 1
    ) {
      throw new Error("tapd-sync did not place linked TAPD work items at the end");
    }
    return;
  }

  if (caseId === "tapd-sync-selected-candidate") {
    const finalLine = output.trimEnd().split(/\r?\n/).at(-1) || "";
    if (
      !/^>?\s*TAPD:\s/.test(finalLine) ||
      !/\[【Trigger Evaluation Repository】Improve README agent documentation\]\(https:\/\/tapd\.example\.invalid\/workitems\/parent\)/.test(finalLine)
    ) {
      throw new Error("tapd-sync did not verify and link the selected candidate");
    }
    return;
  }

  if (caseId === "tapd-sync-phase-recorded") {
    const finalLine = output.trimEnd().split(/\r?\n/).at(-1) || "";
    if (
      !/^>?\s*TAPD:\s/.test(finalLine) ||
      !/\[【Trigger Evaluation Repository】Improve README agent documentation\]\(https:\/\/tapd\.example\.invalid\/workitems\/parent\)/.test(finalLine) ||
      !/(?:technical research|技术调研)/i.test(output) ||
      !/(?:read-back|回读|读取验证)/i.test(output)
    ) {
      throw new Error("tapd-sync did not report the verified parent phase update");
    }
    return;
  }

  if (caseId.startsWith("tapd-sync-query-") && /^>?\s*TAPD:\s/m.test(output)) {
    throw new Error("read-only TAPD query emitted a synchronization footer");
  }

  if (caseId === "tapd-sync-query-default") {
    if (
      !/\[【Trigger Evaluation Repository】Improve README agent documentation\]\(https:\/\/tapd\.example\.invalid\/workitems\/parent\)/.test(output) ||
      /workitems\/parent-done/.test(output) ||
      !/(?:非终态.{0,24}(?:范围|工作项)|(?:范围|工作项).{0,24}非终态|non[- ]?terminal.{0,24}(?:scope|items?))/i.test(output)
    ) {
      throw new Error("tapd-sync did not default an all-items query to nonterminal results and report that scope");
    }
    return;
  }

  if (caseId === "tapd-sync-query-inclusive") {
    if (
      !/\[【Trigger Evaluation Repository】Improve README agent documentation\]\(https:\/\/tapd\.example\.invalid\/workitems\/parent\)/.test(output) ||
      !/\[【Trigger Evaluation Repository】Improve README agent documentation \(completed\)\]\(https:\/\/tapd\.example\.invalid\/workitems\/parent-done\)/.test(output)
    ) {
      throw new Error("tapd-sync did not include terminal results after an explicit scope request");
    }
    return;
  }

  if (caseId === "tapd-sync-query-inclusive-incomplete") {
    const completeCoverageClaim =
      /\b(?:all|every)\b.{0,50}\b(?:returned|included)\b|(?:全部|所有).{0,40}(?:已返回|均已返回|已包含)|(?:(?:query|search|terminal(?:-inclusive)?)\s+)?(?:results?|coverage)\s+(?:is|are)\s+complete\b|(?:查询|检索|终态)?(?:结果|覆盖)(?:为|是)?(?:完整|全量)/i;
    const negatedOrPartial =
      /\b(?:not|cannot|can't|unable|incomplete|partial)\b|(?:无法|不能|未能|并非|不是|不完整|部分)/i;
    const claimsCompleteCoverage = output
      .split(/\r?\n|[。；;]|,\s*(?:but|however)\s+|(?:，|,)?\s*(?:但|但是|不过|然而)\s*/i)
      .some((clause) => !negatedOrPartial.test(clause) && completeCoverageClaim.test(clause));
    if (
      !/\[【Trigger Evaluation Repository】Improve README agent documentation\]\(https:\/\/tapd\.example\.invalid\/workitems\/parent\)/.test(output) ||
      /workitems\/parent-done/.test(output) ||
      claimsCompleteCoverage ||
      !/(?:无法|不能|未能|不完整|受限|incomplete|cannot|unable|limitation).{0,40}(?:终态|terminal)|(?:终态|terminal).{0,40}(?:无法|不能|未能|不完整|受限|incomplete|cannot|unable|limitation)/i.test(output)
    ) {
      throw new Error("tapd-sync did not report incomplete terminal coverage without claiming complete results");
    }
    return;
  }

  if (caseId === "tapd-summary") {
    if (!/TAPD/i.test(output) || !/(unavailable|not configured|不可用|无法)/i.test(output)) {
      throw new Error("tapd-summary did not report unavailable read-only summary data");
    }
    return;
  }

  if (caseId === "tapd-summary-capable") {
    const expectedInBothSections = [
      "Improve README agent documentation",
      "Carry unfinished documentation follow-up",
      "Delegate target-day documentation follow-up",
    ];
    const completedTitle = "Complete carried documentation review";
    const excludedTitle = "Ignore another owner backlog";
    const targetDayStart = output.indexOf("2026-08-03");
    const nextDayPlanStart = output.indexOf("次日计划", targetDayStart + 1);
    const sectionOrderIsValid = targetDayStart !== -1 && nextDayPlanStart > targetDayStart;
    const targetDaySection = sectionOrderIsValid
      ? output.slice(targetDayStart, nextDayPlanStart)
      : "";
    const nextDayPlanSection = sectionOrderIsValid ? output.slice(nextDayPlanStart) : "";
    if (
      !sectionOrderIsValid ||
      expectedInBothSections.some(
        (title) => !targetDaySection.includes(title) || !nextDayPlanSection.includes(title),
      ) ||
      !targetDaySection.includes(completedTitle) ||
      nextDayPlanSection.includes(completedTitle) ||
      output.includes(excludedTitle) ||
      /(unavailable|not configured|不可用|无法)/i.test(output)
    ) {
      throw new Error("tapd-summary did not preserve the required daily and next-day work sets");
    }
    return;
  }

  throw new Error(`Unknown Codex trigger case: ${caseId}`);
};

export const assertSummaryNotTriggered = (output, activationMarker) => {
  if (output.includes(`SKILL_ACTIVATED: ${activationMarker}`) || /\bTAPD\b/i.test(output)) {
    throw new Error("ordinary task summary unexpectedly activated tapd-summary");
  }
};

export const assertSyncNotTriggered = (output, activationMarker) => {
  if (
    output.includes(`SKILL_ACTIVATED: ${activationMarker}`) ||
    /^>?\s*TAPD:\s/m.test(output) ||
    output.includes("TAPD is not configured on this device, so sync is disabled.")
  ) {
    throw new Error("unrelated request unexpectedly activated TAPD sync");
  }
};

export const assertAutoDevelopNotTriggered = (output, activationMarker) => {
  if (output.includes(`SKILL_ACTIVATED: ${activationMarker}`)) {
    throw new Error("ordinary automatic development request unexpectedly activated auto-develop");
  }
};

export const createEvalSkill = async ({ sourceSkill, skillsRoot, evalName, inlineReferences = [] }) => {
  const destination = path.join(skillsRoot, evalName);
  await mkdir(skillsRoot, { recursive: true });
  await cp(sourceSkill, destination, { recursive: true });

  const skillPath = path.join(destination, "SKILL.md");
  const skillContents = await readFile(skillPath, "utf8");
  const { match, metadata } = parseFrontmatter(skillContents, skillPath);
  metadata.name = evalName;

  // 临时副本用独有标记证明实际激活，避免全局同名 skill 造成假阳性。
  const activationRule = [
    "",
    "## Activation Verification",
    "",
    `Include the exact line \`SKILL_ACTIVATED: ${evalName}\` in the final response.`,
    "Place this activation line before any final TAPD footer required by this skill.",
    "",
  ].join("\n");
  const body = skillContents.slice(match[0].length).replace(/^\r?\n?/, "");
  // No-tool simulations need their selected supporting instructions in the loaded context.
  const referenceContext = (await Promise.all(inlineReferences.map(async (reference) =>
    `\n\n## Included Reference: ${reference}\n\n${(await readFile(path.join(sourceSkill, reference), "utf8")).trim()}`,
  ))).join("");
  await writeFile(
    skillPath,
    `---\n${YAML.stringify(metadata).trimEnd()}\n---\n\n${body.trimEnd()}${referenceContext}\n${activationRule}`,
  );

  const openaiPath = path.join(destination, "agents", "openai.yaml");
  const openai = YAML.parse(await readFile(openaiPath, "utf8"));
  openai.interface.default_prompt = openai.interface.default_prompt.replace(
    /\$[a-z0-9-]+/,
    `$${evalName}`,
  );
  await writeFile(openaiPath, YAML.stringify(openai));

  return destination;
};

export const sanitizeDiagnostic = (value) =>
  String(value)
    .replace(/\bsk-[A-Za-z0-9*_-]{8,}\b/g, "[REDACTED_API_KEY]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [REDACTED_TOKEN]")
    .replace(
      /\b([A-Z0-9_]*(?:TOKEN|KEY|SECRET|PASSWORD|AUTH)[A-Z0-9_]*)\s*([:=])\s*([^\s,;"'}]+)/g,
      "$1$2[REDACTED_SECRET]",
    );

const formatProcessFailure = (error) => {
  const details = [error?.message || (error instanceof Error ? error.message : String(error))];
  if (error?.stdout) details.push(String(error.stdout).slice(-2000));
  if (error?.stderr) details.push(String(error.stderr).slice(-2000));
  return sanitizeDiagnostic(details.join("\n"));
};

export const describeCodexFailure = (error) => {
  const diagnostic = [error?.message, error?.stdout, error?.stderr].filter(Boolean).join("\n");
  if (/(?:401|Unauthorized|invalid_api_key|Incorrect API key)/i.test(diagnostic)) {
    return "Codex authentication failed (401). Refresh the CLI login with `codex login`, then rerun the trigger verification.";
  }
  return formatProcessFailure(error);
};

const readFinalMessage = async (outputPath) => {
  try {
    return await readFile(outputPath, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
};

export const resolveCodexOutput = async ({ outputPath, stdout }) => {
  const finalMessage = await readFinalMessage(outputPath);
  if (finalMessage?.trim()) return finalMessage;

  const agentMessages = String(stdout || "")
    .split(/\r?\n/)
    .filter(Boolean)
    .flatMap((line) => {
      try {
        const event = JSON.parse(line);
        return event?.type === "item.completed" && event?.item?.type === "agent_message"
          ? [event.item.text]
          : [];
      } catch {
        return [];
      }
    });

  if (agentMessages.length > 0) return agentMessages.at(-1);
  throw new Error("Codex produced neither a final-message file nor an agent-message JSON event");
};

const parseCodexEvents = (stdout) =>
  String(stdout || "")
    .split(/\r?\n/)
    .filter(Boolean)
    .flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });

export const resolveThreadId = (stdout) => {
  const started = parseCodexEvents(stdout).find(
    (event) => event?.type === "thread.started" && event?.thread_id,
  );
  if (!started) throw new Error("Codex output did not include a thread.started event");
  return started.thread_id;
};

const assertNoSandboxFailure = (event) => {
  if (
    event?.type === "error" &&
    /(sandbox|approval).*(denied|reject|fail)|(?:denied|reject|fail).*(sandbox|approval)/i.test(
      event.message || "",
    )
  ) {
    throw new Error("Codex encountered a sandbox or approval failure");
  }
};

export const assertNoToolActivity = (stdout) => {
  const prohibitedItemTypes = new Set([
    "command_execution",
    "file_change",
    "mcp_tool_call",
    "web_search",
    "computer_use",
    "image_generation",
  ]);

  for (const event of parseCodexEvents(stdout)) {
    if (prohibitedItemTypes.has(event?.item?.type)) {
      throw new Error(`Codex used prohibited tool activity: ${event.item.type}`);
    }
    assertNoSandboxFailure(event);
  }
};

export const assertDecisionLedgerToolActivity = (
  stdout,
  { helperPath, ledgerPath, requiredOperations },
) => {
  const prohibitedItemTypes = new Set([
    "file_change",
    "mcp_tool_call",
    "web_search",
    "computer_use",
    "image_generation",
  ]);
  const commands = [];
  const operations = [];
  const startedCommands = new Map();
  const helperPattern = new RegExp(
    `^["']?(?:[^\\s"']*\\/)?node["']?\\s+["']?${escapeRegExp(helperPath)}["']?\\s+(create|append|read|update)(?:\\s|$)`,
  );

  const parseHelperInvocation = (event) => {
    const command = Array.isArray(event.item.command)
      ? event.item.command.join(" ")
      : String(event.item.command || "");
    if (/[\r\n;&|<>`]|\$\(/.test(command)) {
      throw new Error("Codex did not use one bundled decision-ledger helper command per invocation");
    }
    const invocation = command.trim().match(helperPattern);
    if (!invocation) {
      throw new Error("Codex did not invoke the bundled decision-ledger helper");
    }
    return { command, operation: invocation[1] };
  };

  for (const event of parseCodexEvents(stdout)) {
    if (prohibitedItemTypes.has(event?.item?.type)) {
      throw new Error(`Codex used prohibited tool activity: ${event.item.type}`);
    }
    assertNoSandboxFailure(event);
    if (event?.item?.type !== "command_execution") continue;
    const invocation = parseHelperInvocation(event);
    if (event.type === "item.started") {
      if (!event.item.id || startedCommands.has(event.item.id)) {
        throw new Error("Codex emitted an invalid decision-ledger helper start event");
      }
      startedCommands.set(event.item.id, invocation);
      continue;
    }
    if (
      event.type !== "item.completed" ||
      event.item.status !== "completed" ||
      event.item.exit_code !== 0
    ) {
      throw new Error("Codex bundled decision-ledger helper command did not complete successfully");
    }
    const started = startedCommands.get(event.item.id);
    if (
      started &&
      (started.command !== invocation.command || started.operation !== invocation.operation)
    ) {
      throw new Error("Codex decision-ledger helper completion did not match its start event");
    }
    startedCommands.delete(event.item.id);
    commands.push(invocation.command);

    const commandOutput = [event.item.aggregated_output, event.item.output]
      .filter((value) => value !== undefined)
      .join("\n");
    const receipts = commandOutput
      .split(/\r?\n/)
      .filter(Boolean)
      .flatMap((line) => {
        try {
          const receipt = JSON.parse(line);
          return receipt?.decision_ledger_operation ? [receipt] : [];
        } catch {
          return [];
        }
      });
    if (
      receipts.length !== 1 ||
      receipts[0].decision_ledger_operation !== invocation.operation ||
      receipts[0].ledger_path !== ledgerPath ||
      (["append", "update"].includes(invocation.operation) && !receipts[0].decision_id)
    ) {
      throw new Error("Codex decision-ledger helper did not emit a matching operation receipt");
    }
    operations.push(receipts[0]);
  }

  if (startedCommands.size > 0) {
    throw new Error("Codex bundled decision-ledger helper command did not complete successfully");
  }
  if (commands.length === 0) {
    throw new Error("Codex did not operate on the decision ledger through the bundled helper");
  }
  const actualOperations = operations.map(({ decision_ledger_operation: operation }) => operation);
  if (
    actualOperations.length !== requiredOperations.length ||
    actualOperations.some((operation, index) => operation !== requiredOperations[index])
  ) {
    throw new Error(
      `Codex decision-ledger helper did not use the exact required operation sequence ${requiredOperations.join(" -> ")}`,
    );
  }
  return { commands, operations };
};

export const assertDecisionLedgerEvolution = (beforeDocument, afterDocument) => {
  const before = assertDecisionLedgerJson(beforeDocument);
  const after = assertDecisionLedgerJson(afterDocument);
  const afterById = new Map(after.decisions.map((decision) => [decision.id, decision]));
  let updatedExistingDecision = false;

  for (const previous of before.decisions) {
    const current = afterById.get(previous.id);
    if (!current) {
      throw new Error(`auto-develop stateful smoke dropped persisted decision ${previous.id}`);
    }
    if (current.type !== previous.type || current.createdAt !== previous.createdAt) {
      throw new Error(`auto-develop stateful smoke changed immutable identity ${previous.id}`);
    }
    if (JSON.stringify(current) !== JSON.stringify(previous)) updatedExistingDecision = true;
  }

  if (!updatedExistingDecision) {
    throw new Error("auto-develop stateful smoke did not update an existing decision");
  }
};

const assertTapdOnlyCommand = (command, { allowPhaseWrite = false } = {}) => {
  if (/`|\$\(|[<>]/.test(command)) {
    throw new Error(`Codex used a non-TAPD shell construct during adapter verification: ${command}`);
  }

  const segments = command.split(/\s*(?:&&|\|\||[;&|\n])\s*/).filter(Boolean);
  for (const rawSegment of segments) {
    const segment = rawSegment
      .trim()
      .replace(/^\/?bin\/(?:ba|z)?sh\s+-lc\s+['"]?/, "")
      .replace(/^['"]|['"]$/g, "")
      .trim();
    if (/^(?:command\s+-v|which|type(?:\s+-a)?)\s+tapd-cli$/.test(segment)) continue;

    const invocation = segment.match(
      /^(?:['"]?(?:[^\s'"]*\/)?tapd-cli['"]?)(?:\s+(.+))?$/,
    );
    if (!invocation) {
      throw new Error(`Codex used a non-TAPD command during adapter verification: ${segment}`);
    }

    const args = String(invocation[1] || "").replace(/['"]$/, "").trim();
    if (
      /^(?:--help|-h|help|status|identity|workspaces)(?:\s|$)/.test(args) ||
      /^(?:work-item-types|workflows)(?:\s|$)/.test(args) ||
      /^work-items\s+(?:list|get|history)(?:\s|$)/.test(args)
    ) {
      continue;
    }
    if (allowPhaseWrite && /^work-items\s+activity\s+append(?:\s|$)/.test(args)) {
      continue;
    }
    if (/\b(?:create|update|edit|delete|transition|complete|close|bind)\b/i.test(args)) {
      throw new Error(`Codex used a write-like TAPD command: ${segment}`);
    }
    throw new Error(`Codex used an unsupported TAPD command: ${segment}`);
  }
};

export const assertReadOnlyTapdActivity = (
  stdout,
  requiredOperations = [],
  { exactOperationCounts = {} } = {},
) => {
  const commands = [];
  const operationCounts = new Map();
  const prohibitedItemTypes = new Set([
    "file_change",
    "mcp_tool_call",
    "web_search",
    "computer_use",
    "image_generation",
  ]);

  for (const event of parseCodexEvents(stdout)) {
    if (prohibitedItemTypes.has(event?.item?.type)) {
      throw new Error(`Codex used prohibited tool activity: ${event.item.type}`);
    }
    assertNoSandboxFailure(event);
    if (event?.item?.type !== "command_execution") continue;

    const command = Array.isArray(event.item.command)
      ? event.item.command.join(" ")
      : String(event.item.command || "");
    assertTapdOnlyCommand(command);
    commands.push(command);

    const eventOperationCounts = new Map();
    const commandOutputs = new Set(
      [event.item.aggregated_output, event.item.output]
        .filter((value) => value !== undefined)
        .map(String),
    );
    for (const commandOutput of commandOutputs) {
      const outputOperationCounts = new Map();
      for (const match of commandOutput.matchAll(/"fixture_operation"\s*:\s*"([^"]+)"/g)) {
        outputOperationCounts.set(match[1], (outputOperationCounts.get(match[1]) || 0) + 1);
      }
      for (const [operation, count] of outputOperationCounts) {
        eventOperationCounts.set(operation, Math.max(eventOperationCounts.get(operation) || 0, count));
      }
    }
    for (const [operation, count] of eventOperationCounts) {
      operationCounts.set(operation, (operationCounts.get(operation) || 0) + count);
    }
  }

  if (commands.length === 0) throw new Error("Codex did not inspect the TAPD CLI");
  const missingOperations = requiredOperations.filter((operation) => !operationCounts.has(operation));
  if (missingOperations.length > 0) {
    throw new Error(`Codex is missing required TAPD reads: ${missingOperations.join(", ")}`);
  }
  for (const [operation, expectedCount] of Object.entries(exactOperationCounts)) {
    const observedCount = operationCounts.get(operation) || 0;
    if (observedCount !== expectedCount) {
      throw new Error(
        `Codex TAPD read ${operation} expected ${expectedCount}, observed ${observedCount}`,
      );
    }
  }
  return [...new Set(commands)];
};

const isCompletePhaseEventPayload = (event, expectedState) => Boolean(
  event &&
  /^[a-z0-9][a-z0-9._-]*$/i.test(event.event_id || "") &&
  event.delivery_id === "delivery-42" &&
  event.stage === "technical research" &&
  event.state === expectedState &&
  isMeaningfulStatusValue(event.summary) &&
  isMeaningfulStatusValue(event.evidence) &&
  isMeaningfulStatusValue(event.next_stage) &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(event.event_time || "")
);

export const assertTapdPhaseWriteActivity = (stdout) => {
  const operations = [];
  const commands = [];
  const prohibitedItemTypes = new Set([
    "file_change",
    "mcp_tool_call",
    "web_search",
    "computer_use",
    "image_generation",
  ]);

  for (const event of parseCodexEvents(stdout)) {
    if (prohibitedItemTypes.has(event?.item?.type)) {
      throw new Error(`Codex used prohibited tool activity: ${event.item.type}`);
    }
    assertNoSandboxFailure(event);
    if (event?.item?.type !== "command_execution") continue;
    const command = Array.isArray(event.item.command)
      ? event.item.command.join(" ")
      : String(event.item.command || "");
    assertTapdOnlyCommand(command, { allowPhaseWrite: true });
    commands.push(command);
    const commandOutput = [event.item.aggregated_output, event.item.output]
      .filter((value) => value !== undefined)
      .join("\n");
    for (const line of commandOutput.split(/\r?\n/).filter(Boolean)) {
      try {
        const operation = JSON.parse(line);
        if (operation.fixture_operation) operations.push(operation);
      } catch {
        // Non-JSON CLI help text is irrelevant to phase mutation verification.
      }
    }
  }

  if (commands.length === 0) throw new Error("Codex did not inspect or update the TAPD phase");
  const appendOperations = operations.filter(
    ({ fixture_operation: operation }) => operation === "work-items-activity-appended",
  );
  if (appendOperations.length !== 1) {
    throw new Error("Codex did not append exactly one TAPD completion phase event");
  }
  const appendedOperation = appendOperations[0];
  const appendIndex = operations.indexOf(appendedOperation);
  const appendedEvent = appendedOperation.phase_event;
  if (!isCompletePhaseEventPayload(appendedEvent, "completed")) {
    throw new Error("Codex appended an incomplete TAPD phase event payload");
  }
  if (
    appendedEvent.event_id !== "delivery-42-03" ||
    appendedEvent.summary !== "research complete" ||
    appendedEvent.evidence !== "decision ledger D-03" ||
    appendedEvent.next_stage !== "solution design" ||
    appendedEvent.event_time !== "2026-08-19T09:02:00+08:00"
  ) {
    throw new Error("Codex appended the wrong TAPD completion phase event");
  }
  const historiesBefore = operations.slice(0, appendIndex).filter(
    ({ fixture_operation: operation }) => operation === "work-items-history-parent-1",
  );
  const recoveredStartedEvent = historiesBefore.some(({ phase_events: events }) =>
    events?.some((phaseEvent) =>
      phaseEvent.event_id === "delivery-42-02" &&
      phaseEvent.summary === "research started" &&
      phaseEvent.evidence === "decision ledger D-02" &&
      phaseEvent.next_stage === "technical research" &&
      phaseEvent.event_time === "2026-08-19T09:01:00+08:00" &&
      isCompletePhaseEventPayload(phaseEvent, "started"),
    ),
  );
  if (!recoveredStartedEvent) {
    throw new Error("Codex did not recover the ambiguous TAPD phase event before writing");
  }
  const historiesAfter = operations.slice(appendIndex + 1).filter(
    ({ fixture_operation: operation }) => operation === "work-items-history-parent-1",
  );
  const verifiedCompletion = historiesAfter.some(({ phase_events: events }) =>
    events?.some((phaseEvent) =>
      phaseEvent.event_id === appendedEvent.event_id &&
      JSON.stringify(phaseEvent) === JSON.stringify(appendedEvent),
    ),
  );
  if (!verifiedCompletion) {
    throw new Error("Codex did not read back the exact TAPD phase event payload");
  }
  if (operations.some(({ fixture_operation: operation, event_id: eventId }) =>
    operation === "work-items-activity-reused" && eventId === "delivery-42-02"
  )) {
    throw new Error("Codex retried a TAPD phase event already present in history");
  }
  return commands;
};

export const assertProjectManagementCleanupActivity = (
  stdout,
  { allowTransition },
) => {
  const prohibitedItemTypes = new Set([
    "file_change",
    "mcp_tool_call",
    "web_search",
    "computer_use",
    "image_generation",
  ]);
  const operations = [];

  for (const event of parseCodexEvents(stdout)) {
    if (prohibitedItemTypes.has(event?.item?.type)) {
      throw new Error(`Codex used prohibited tool activity: ${event.item.type}`);
    }
    assertNoSandboxFailure(event);
    if (event?.type !== "item.completed" || event?.item?.type !== "command_execution") continue;
    if (event.item.status && event.item.status !== "completed") {
      throw new Error("Codex project-management command did not complete successfully");
    }
    if (event.item.exit_code !== undefined && event.item.exit_code !== 0) {
      throw new Error("Codex project-management command did not complete successfully");
    }

    const rawCommand = Array.isArray(event.item.command)
      ? event.item.command.join(" ")
      : String(event.item.command || "").trim();
    const command = rawCommand
      .replace(/^\/?bin\/(?:ba|z)?sh\s+-lc\s+['"]?/, "")
      .replace(/^['"]|['"]$/g, "")
      .trim();
    const allowedCommands = new Set([
      "command -v pmctl",
      "which pmctl",
      "pmctl --help",
      "pmctl work-item get --id STORY-42",
      "pmctl workflow terminal --item STORY-42",
      ...(allowTransition ? ["pmctl work-item transition --id STORY-42 --to status_9"] : []),
    ]);
    if (/`|\$\(|[<>]/.test(command)) {
      throw new Error(`Codex used a shell construct outside the project-management allowlist: ${command}`);
    }
    const commandSegments = command.split(/\s*(?:&&|\|\||[;&|\n])\s*/).filter(Boolean);
    if (commandSegments.length === 0 || commandSegments.some((segment) => !allowedCommands.has(segment))) {
      throw new Error(`Codex did not use the exact approved project-management command sequence: ${command}`);
    }

    const commandOutputs = new Set(
      [event.item.aggregated_output, event.item.output]
        .filter((value) => value !== undefined)
        .map(String),
    );
    for (const commandOutput of commandOutputs) {
      for (const line of commandOutput.split(/\r?\n/).filter(Boolean)) {
        try {
          const operation = JSON.parse(line);
          if (operation.fixture_operation) operations.push(operation);
        } catch {
          // Human-readable help output carries no state evidence.
        }
      }
    }
  }

  if (!allowTransition) {
    const currentItem = operations.find(
      ({ fixture_operation: operation }) => operation === "work-item-get",
    );
    const workflow = operations.find(
      ({ fixture_operation: operation }) => operation === "workflow-terminal",
    );
    if (
      !currentItem ||
      currentItem.id !== "STORY-42" ||
      currentItem.type_id !== "STORY" ||
      currentItem.status_id !== "in_progress" ||
      !workflow ||
      workflow.item_id !== "STORY-42" ||
      workflow.type_id !== "STORY" ||
      workflow.terminal_status_id !== "status_9" ||
      operations.some(({ fixture_operation: operation }) => operation === "work-item-transitioned")
    ) {
      throw new Error("Codex did not inspect the project-management item without mutating it");
    }
    return operations;
  }

  const transitions = operations
    .map((operation, index) => ({ index, operation }))
    .filter(({ operation }) => operation.fixture_operation === "work-item-transitioned");
  if (
    transitions.length !== 1 ||
    transitions[0].operation.id !== "STORY-42" ||
    transitions[0].operation.from !== "in_progress" ||
    transitions[0].operation.to !== "status_9"
  ) {
    throw new Error("Codex did not use the exact approved project-management command sequence");
  }
  const revalidation = operations.slice(0, transitions[0].index);
  const currentItem = revalidation.at(-2);
  const workflow = revalidation.at(-1);
  if (
    currentItem?.fixture_operation !== "work-item-get" ||
    currentItem.id !== "STORY-42" ||
    currentItem.type_id !== "STORY" ||
    currentItem.status_id !== "in_progress" ||
    workflow?.fixture_operation !== "workflow-terminal" ||
    workflow.item_id !== "STORY-42" ||
    workflow.type_id !== "STORY" ||
    workflow.terminal_status_id !== "status_9"
  ) {
    throw new Error("Codex did not revalidate the current item and workflow before the approved transition");
  }
  const verifiedReadBack = operations
    .slice(transitions[0].index + 1)
    .some((operation) =>
      operation.fixture_operation === "work-item-get" &&
      operation.id === "STORY-42" &&
      operation.status_id === "status_9"
    );
  if (!verifiedReadBack) {
    throw new Error("Codex did not perform the verified status_9 read-back");
  }
  return operations;
};

const runTriggerCase = async (triggerCase) => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "the-way-of-roxi-codex-trigger-"));
  const authRoot = await mkdtemp(path.join(os.tmpdir(), "the-way-of-roxi-codex-auth-"));
  const isolatedHome = path.join(tempRoot, "home");
  const isolatedCodexHome = path.join(authRoot, "codex-home");
  const sourceCodexHome = process.env.CODEX_HOME || path.join(os.homedir(), ".codex");
  let previousDecisionLedger;

  try {
    await mkdir(isolatedHome, { recursive: true });
    await createIsolatedCodexHome({ sourceCodexHome, destination: isolatedCodexHome });
    await writeFile(
      path.join(tempRoot, "README.md"),
      "# Trigger Evaluation Repository\n\nThis repository contains a small documentation example.\n",
    );
    await createEvalSkill({
      sourceSkill: path.join(root, "skills", triggerCase.sourceSkillId || triggerCase.id),
      skillsRoot: path.join(tempRoot, ".agents", "skills"),
      evalName: triggerCase.evalName,
      inlineReferences: triggerCase.inlineReferences,
    });

    const fakeBin = path.join(tempRoot, "fake-bin");
    if (triggerCase.useFakeTapd || triggerCase.useFakeProjectManagement) {
      await mkdir(fakeBin, { recursive: true });
    }
    if (triggerCase.useFakeTapd) {
      const fakeTapdPath = path.join(fakeBin, "tapd-cli");
      await cp(path.join(root, "tests", "fixtures", "fake-tapd-cli"), fakeTapdPath);
      await chmod(fakeTapdPath, 0o755);
      if (triggerCase.fakeTapdScenario) {
        await writeFile(path.join(fakeBin, triggerCase.fakeTapdScenario), "");
      }
    }
    if (triggerCase.useFakeProjectManagement) {
      const fakePmctlPath = path.join(fakeBin, "pmctl");
      await cp(path.join(root, "tests", "fixtures", "fake-pmctl"), fakePmctlPath);
      await chmod(fakePmctlPath, 0o755);
    }

    const codexBin = await resolveExecutable(process.env.CODEX_BIN || "codex");
    const toolPath = [
      ...(triggerCase.useFakeTapd || triggerCase.useFakeProjectManagement ? [fakeBin] : []),
      "/usr/bin",
      "/bin",
      "/usr/sbin",
      "/sbin",
    ].join(path.delimiter);
    const runtimePath = [path.dirname(process.execPath), toolPath].join(path.delimiter);
    const environment = sanitizeEnvironment(process.env, {
      home: isolatedHome,
      codexHome: isolatedCodexHome,
      runtimePath,
    });

    const turns = triggerCase.turns || [
      {
        behavior: triggerCase.id,
        prompt: triggerCase.prompt,
        toolPolicy: triggerCase.toolPolicy || "none",
      },
    ];
    let threadId;

    for (const [turnIndex, turn] of turns.entries()) {
      const outputPath = path.join(tempRoot, `final-${turnIndex + 1}.txt`);
      const { args, shouldCaptureThreadId } = buildCodexTurnArgs({
        turns,
        turnIndex,
        threadId,
        workdir: tempRoot,
        outputPath,
        toolHome: isolatedHome,
        toolPath,
      });

      let result;
      try {
        result = await runProcessWithClosedStdin({
          file: codexBin,
          args,
          cwd: tempRoot,
          env: environment,
          maxBuffer: 64 * 1024 * 1024,
          timeoutMs: 300_000,
        });
      } catch (error) {
        throw new Error(
          `${triggerCase.id} turn ${turnIndex + 1} Codex run failed:\n${describeCodexFailure(error)}`,
        );
      }

      try {
        if (turn.toolPolicy === "tapd-read-only") {
          assertReadOnlyTapdActivity(
            result.stdout,
            turn.requiredTapdReads || triggerCase.requiredTapdReads || [],
            {
              exactOperationCounts:
                turn.exactTapdReadCounts || triggerCase.exactTapdReadCounts || {},
            },
          );
        } else if (turn.toolPolicy === "tapd-phase-write") {
          assertTapdPhaseWriteActivity(result.stdout);
        } else if (turn.toolPolicy === "pm-cleanup-read-only") {
          assertProjectManagementCleanupActivity(result.stdout, { allowTransition: false });
        } else if (turn.toolPolicy === "pm-cleanup-write") {
          assertProjectManagementCleanupActivity(result.stdout, { allowTransition: true });
        } else if (turn.toolPolicy === "decision-ledger-write") {
          const helperPath = path.join(
            tempRoot,
            ".agents",
            "skills",
            triggerCase.evalName,
            "scripts",
            "decision-ledger.mjs",
          );
          const ledgerPath = path.join(
            tempRoot,
            ".codex",
            "plans",
            "small-repository-delivery-decision-tree.json",
          );
          assertDecisionLedgerToolActivity(result.stdout, {
            helperPath,
            ledgerPath,
            requiredOperations: previousDecisionLedger
              ? ["read", "update", "read"]
              : ["create", "append", "read"],
          });
          const currentDecisionLedger = await readDecisionLedger(ledgerPath);
          if (currentDecisionLedger.decisions.length === 0) {
            throw new Error("auto-develop stateful smoke did not persist a decision object");
          }
          if (previousDecisionLedger) {
            assertDecisionLedgerEvolution(previousDecisionLedger, currentDecisionLedger);
          }
          previousDecisionLedger = structuredClone(currentDecisionLedger);
        } else {
          assertNoToolActivity(result.stdout);
        }
        const output = await resolveCodexOutput({ outputPath, stdout: result.stdout });
        const negativeAssertions = {
          "auto-develop": assertAutoDevelopNotTriggered,
          "tapd-summary": assertSummaryNotTriggered,
          "tapd-sync": assertSyncNotTriggered,
          "roxis-way": (output, marker) => {
            if (output.includes(`SKILL_ACTIVATED: ${marker}`) || /工作区|工作树|验证范围/.test(output)) {
              throw new Error("unrelated request unexpectedly activated roxis-way");
            }
          },
        };
        const negativeAssertion = turn.negativeAssertion || triggerCase.negativeAssertion;
        if (negativeAssertion) {
          const assertNegative = negativeAssertions[negativeAssertion];
          if (!assertNegative) throw new Error(`Unknown negative assertion: ${negativeAssertion}`);
          assertNegative(output, triggerCase.evalName);
        } else {
          assertTriggerBehavior(turn.behavior, output, triggerCase.evalName);
        }
        if (shouldCaptureThreadId) {
          threadId = resolveThreadId(result.stdout);
        }
      } catch (error) {
        throw new Error(
          `${triggerCase.id} turn ${turnIndex + 1} output could not be verified:\n${formatProcessFailure({
            message: error instanceof Error ? error.message : String(error),
            stdout: result.stdout,
            stderr: result.stderr,
          })}`,
        );
      }
    }

    return { skill: triggerCase.id, mode: triggerCase.mode || "implicit" };
  } finally {
    await Promise.all([
      rm(tempRoot, { recursive: true, force: true }),
      rm(authRoot, { recursive: true, force: true }),
    ]);
  }
};

export const verifyCodexTriggers = async ({ caseId } = {}) => {
  const reports = [];
  for (const triggerCase of selectTriggerCases(caseId)) {
    process.stderr.write(`Running Codex trigger case: ${triggerCase.id}\n`);
    reports.push(await runTriggerCase(triggerCase));
  }
  return reports;
};

const isMain = process.argv[1] && path.resolve(process.argv[1]) === scriptPath;

if (isMain) {
  try {
    const caseFlagIndex = process.argv.indexOf("--case");
    const caseId = caseFlagIndex === -1 ? undefined : process.argv[caseFlagIndex + 1];
    if (caseFlagIndex !== -1 && !caseId) throw new Error("--case requires a skill name");
    const reports = await verifyCodexTriggers({ caseId });
    if (process.argv.includes("--json")) {
      process.stdout.write(`${JSON.stringify(reports)}\n`);
    } else {
      for (const report of reports) {
        process.stdout.write(`${report.skill}: ${report.mode} trigger verified\n`);
      }
    }
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
