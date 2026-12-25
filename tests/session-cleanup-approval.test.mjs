import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  computePlanHash,
  renderCleanupApprovalHtml,
  validateCleanupPlan,
  validateDecisionSubmission,
} from "../skills/session-cleanup/scripts/render-cleanup-plan.mjs";
import {
  controlApprovalService,
  startApprovalService,
  waitForApprovalDecision,
} from "../skills/session-cleanup/scripts/serve-cleanup-approval.mjs";

const execFileAsync = promisify(execFile);
const renderCli = new URL("../skills/session-cleanup/scripts/render-cleanup-plan.mjs", import.meta.url).pathname;
const serviceCli = new URL("../skills/session-cleanup/scripts/serve-cleanup-approval.mjs", import.meta.url).pathname;

const samplePlan = (overrides = {}) => ({
  schemaVersion: 1,
  language: "zh",
  revision: 1,
  generatedAt: "2026-12-25T10:00:00+08:00",
  delivery: {
    id: "pr-42-deadbeef",
    title: "PR #42 会话清理方案",
    summary: "PR #42 已确认合入 main，按默认策略分类整理。",
    repository: "roxi3906/the-way-of-roxi",
    mainRepoRoot: "/tmp/main-repo",
    archiveDir: "/tmp/main-repo/.ai/session-archive/pr-42-deadbeef",
    pr: {
      number: 42,
      url: "https://example.invalid/roxi3906/the-way-of-roxi/pull/42",
      state: "merged",
      baseBranch: "main",
      headBranch: "feat/approval-web",
      remote: "origin",
      headSha: "aaa111",
      mergeSha: "deadbeef",
    },
  },
  revisionNotes: "",
  categories: [
    {
      id: "non_reproducible_assets",
      title: "不可重现资产与会话记录",
      description: "创意制作、架构设计、思路整理、实施方案与会话记录，默认归档至主仓库私有目录。",
    },
    {
      id: "reproducible_artifacts",
      title: "测试与验收产物",
      description: "测试数据、测试报告、模拟数据、验收报告与截图，默认直接删除。",
    },
    {
      id: "git_and_worktrees",
      title: "Git 分支与 Worktree",
      description: "安全门禁全部通过后的分支与工作树清理。",
    },
  ],
  items: [
    {
      id: "doc-arch",
      category: "non_reproducible_assets",
      resourceType: "架构设计",
      title: "审批网页架构设计",
      pathOrRef: "/tmp/wt/.ai/plans/arch.md",
      targetPath: "/tmp/main-repo/.ai/session-archive/pr-42-deadbeef/arch.md",
      defaultAction: "archive",
      allowedActions: ["archive", "keep", "delete"],
      risk: "LOW",
      blocked: false,
      blockedReason: "",
      classificationReason: "架构设计属于不可重现资产，默认归档。",
      evidence: "任务私有未跟踪文档，归档目录已忽略且无重名。",
      command: "mv -n /tmp/wt/.ai/plans/arch.md /tmp/main-repo/.ai/session-archive/pr-42-deadbeef/arch.md",
      recovery: "将归档文件移回原路径。",
      machine: "",
      link: "",
    },
    {
      id: "session-thread",
      category: "non_reproducible_assets",
      resourceType: "开发会话",
      sessionName: "PR #42 主开发会话",
      sessionTool: "T3 Code (t3_thread_organize)",
      title: "PR #42 主开发线程",
      pathOrRef: "t3://thread/demo-42",
      targetPath: "",
      defaultAction: "archive_session",
      allowedActions: ["archive_session", "keep"],
      risk: "LOW",
      blocked: false,
      blockedReason: "",
      classificationReason: "宿主提供原生会话管理归档能力，仅支持通过工具归档会话或保留现状（不支持归档到主仓库私有目录）。",
      evidence: "本次交付主线程，状态已完成。",
      command: "t3_thread_organize(threadId=\"demo-42\", action=\"archive\")",
      recovery: "在 T3 Code 归档列表中可重新打开该线程。",
      machine: "",
      link: "",
    },
    {
      id: "session-unsupported",
      category: "non_reproducible_assets",
      resourceType: "开发会话",
      sessionName: "PR #42 早期调研会话",
      sessionTool: "Cursor（暂不支持自动归档）",
      sessionArchiveUnsupported: true,
      title: "PR #42 早期方案调研会话（需手动归档）",
      pathOrRef: "cursor://session/demo-42-early",
      targetPath: "",
      defaultAction: "keep",
      allowedActions: ["keep"],
      risk: "LOW",
      blocked: false,
      blockedReason: "",
      classificationReason: "该会话所属工具暂不支持原生归档接口，整理至独立分区供手动处理。",
      evidence: "本次交付关联的早期调研会话，工具未暴露归档 API。",
      command: "none",
      recovery: "请在 Cursor 会话面板中手动归档或保留。",
      machine: "",
      link: "",
    },
    {
      id: "test-report",
      category: "reproducible_artifacts",
      resourceType: "测试报告",
      title: "E2E 验收报告与截图",
      pathOrRef: "/tmp/wt/.ai/tmp/e2e-report.json",
      targetPath: "",
      defaultAction: "delete",
      allowedActions: ["delete", "archive", "keep"],
      risk: "LOW",
      blocked: false,
      blockedReason: "",
      classificationReason: "测试与验收报告可重现，默认直接删除。",
      evidence: "任务执行生成的临时测试报告。",
      command: "rm /tmp/wt/.ai/tmp/e2e-report.json",
      recovery: "重新执行测试套件即可再生。",
      machine: "",
      link: "",
    },
    {
      id: "remote-branch",
      category: "git_and_worktrees",
      resourceType: "远端任务分支",
      title: "origin/feat/approval-web",
      pathOrRef: "origin/feat/approval-web",
      targetPath: "",
      defaultAction: "delete",
      allowedActions: ["delete", "keep"],
      risk: "MEDIUM",
      blocked: false,
      blockedReason: "",
      classificationReason: "合并后远端头未变化，安全删除。",
      evidence: "PR #42 已合并，远端分支非保护且指向合并 head。",
      command: "git push origin --delete feat/approval-web",
      recovery: "可从已记录 SHA aaa111 重新创建分支。",
      machine: "",
      link: "",
    },
  ],
  ...overrides,
});

const until = async (check) => {
  for (let i = 0; i < 120; i += 1) {
    const result = await check();
    if (result) return result;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("Timed out waiting for condition");
};

test("renderer validates schema, escapes untrusted HTML, enforces Marrs Green theme, and keeps offline HTML network-free", () => {
  const plan = samplePlan();
  plan.items[0].title = '<script>alert("xss")</script>架构设计';
  const htmlOffline = renderCleanupApprovalHtml(plan, { live: false });
  const htmlLive = renderCleanupApprovalHtml(plan, { live: true });

  assert.match(htmlOffline, /--marrs:\s*#008c8c/i);
  assert.match(htmlOffline, /批准并执行清理/);
  assert.match(htmlOffline, /调整方案/);
  assert.match(htmlOffline, /&lt;script&gt;alert\(&quot;xss&quot;\)&lt;\/script&gt;/);
  assert.doesNotMatch(htmlOffline, /<script>alert\("xss"\)<\/script>/);
  assert.doesNotMatch(htmlOffline, /EventSource/);
  assert.match(htmlOffline, /connect-src 'none'/);
  assert.match(htmlLive, /EventSource/);
  assert.match(htmlLive, /connect-src 'self'/);

  // Action-based grouping, distinct group surfaces, sticky shadow headings, capability-scoped buttons, and tag ordering.
  assert.match(htmlOffline, /data-action-group="archive"/);
  assert.match(htmlOffline, /data-action-group="archive_session"/);
  assert.match(htmlOffline, /data-action-group="delete"/);
  assert.match(htmlOffline, /data-action-group="keep"/);
  assert.match(htmlOffline, /data-action-group="manual_sessions"/);
  assert.match(htmlOffline, /--group-archive-body:/);
  assert.match(htmlOffline, /--group-archive-session-body:/);
  assert.match(htmlOffline, /--group-delete-body:/);
  assert.match(htmlOffline, /--group-transition-body:/);
  assert.match(htmlOffline, /--group-keep-body:/);
  assert.match(htmlOffline, /--group-manual-sessions-body:/);
  assert.match(htmlOffline, /T3 Code \(t3_thread_organize\)/);
  assert.match(htmlOffline, /通过工具归档会话/);
  assert.match(htmlOffline, /\.action-group-head\.is-stuck/);
  assert.match(htmlOffline, /bindStickyHeadings/);
  assert.match(htmlOffline, /armActionChange/);
  assert.match(htmlOffline, /commitActionChange/);
  assert.match(htmlOffline, /id="decision-bar-receipt"/);
  assert.match(htmlOffline, /replaceDecisionBarWithReceipt/);
  assert.doesNotMatch(htmlOffline, /<select\b/);
  assert.doesNotMatch(htmlOffline, /LOW · 低风险|MEDIUM · 中风险|HIGH · 高风险/);

  // Session item tag ordering: modified -> pure English risk -> session name -> session tool -> category/type.
  const sessionRow = htmlOffline.match(/data-item-id="session-thread"[\s\S]*?<\/li>/)?.[0] || "";
  const sessionTags = sessionRow.match(/<div class="item-tags-row">[\s\S]*?<\/div>/)?.[0] || "";
  assert.match(sessionTags, />LOW<\/span>/);
  const idxModified = sessionTags.indexOf("pill-modified");
  const idxRisk = sessionTags.indexOf("pill-risk-low");
  const idxSessionName = sessionTags.indexOf("pill-session-name");
  const idxSessionTool = sessionTags.indexOf("pill-session-tool");
  const idxCategory = sessionTags.indexOf("pill-category");
  assert.ok(
    idxModified >= 0 &&
      idxRisk > idxModified &&
      idxSessionName > idxRisk &&
      idxSessionTool > idxSessionName &&
      idxCategory > idxSessionTool,
    "Tags must appear in order: modified -> English risk -> session name -> session tool -> category",
  );

  // Session thread only renders supported actions (archive_session + keep), omitting unsupported repo archive.
  const sessionBtns = sessionRow.match(/<div class="action-btn-group"[\s\S]*?<\/div>/)?.[0] || "";
  assert.equal((sessionBtns.match(/class="action-icon-btn/g) || []).length, 2);
  assert.match(sessionBtns, /data-action="archive_session"/);
  assert.match(sessionBtns, /data-action="keep"/);
  assert.doesNotMatch(sessionBtns, /data-action="archive"/);
  assert.doesNotMatch(sessionBtns, /data-action="delete"/);

  // Unsupported-tool session is placed in the dedicated manual_sessions section with only its supported keep button.
  const manualSection =
    htmlOffline.match(/<section class="action-group" data-action-group="manual_sessions"[\s\S]*?<\/section>/)?.[0] || "";
  assert.match(manualSection, /data-item-id="session-unsupported"/);
  assert.match(manualSection, /PR #42 早期调研会话/);

  // Branch item renders ONLY its 2 supported actions (delete + keep), omitting unsupported archive.
  const branchBlock = htmlOffline.match(/data-item-id="remote-branch"[\s\S]*?<\/div>\s*<span class="action-active-caption"/)?.[0] || "";
  assert.equal((branchBlock.match(/class="action-icon-btn/g) || []).length, 2);
  assert.match(branchBlock, /data-action="delete"/);
  assert.match(branchBlock, /data-action="keep"/);
  assert.doesNotMatch(branchBlock, /data-action="archive"/);

  // English rendering works as well.
  const enHtml = renderCleanupApprovalHtml(samplePlan({ language: "en" }), { live: false });
  assert.match(enHtml, /Approve &amp; Execute Cleanup/);
  assert.match(enHtml, /Adjust Plan/);
});

test("schema validator rejects unsafe URLs, disallowed defaults, and executable blocked items", () => {
  const badUrl = samplePlan();
  badUrl.delivery.pr.url = "javascript:alert(1)";
  assert.throws(() => validateCleanupPlan(badUrl), /Unsafe URL/);

  const badDefault = samplePlan();
  badDefault.items[4].defaultAction = "archive";
  assert.throws(() => validateCleanupPlan(badDefault), /allowedActions/);

  const badBlocked = samplePlan();
  badBlocked.items[3].blocked = true;
  badBlocked.items[3].blockedReason = "Dirty worktree";
  assert.throws(() => validateCleanupPlan(badBlocked), /Blocked item/);

  const badUnsupportedSession = samplePlan();
  badUnsupportedSession.items[2].allowedActions = ["archive_session", "keep"];
  assert.throws(() => validateCleanupPlan(badUnsupportedSession), /sessionArchiveUnsupported/);
});

test("decision validator enforces approve vs revise semantics and rejects stale or illegal overrides", () => {
  const plan = samplePlan();
  const hash = computePlanHash(plan);

  const clean = validateDecisionSubmission(
    plan,
    { planHash: hash, mode: "approve", globalComment: "", items: [] },
    hash,
  );
  assert.equal(clean.mode, "approve");
  assert.equal(clean.changedCount, 0);
  assert.equal(clean.commentCount, 0);

  const edited = validateDecisionSubmission(
    plan,
    {
      planHash: hash,
      mode: "revise",
      globalComment: "",
      items: [{ id: "test-report", selectedAction: "archive", comment: "保留这份压测报告" }],
    },
    hash,
  );
  assert.equal(edited.mode, "revise");
  assert.equal(edited.changedCount, 1);
  assert.equal(edited.commentCount, 1);

  // Tampered approve when dirty must be rejected.
  assert.throws(
    () =>
      validateDecisionSubmission(
        plan,
        { planHash: hash, mode: "approve", globalComment: "请改成保留", items: [] },
        hash,
      ),
    /revise mode/,
  );

  // Stale planHash -> 409.
  assert.throws(
    () => validateDecisionSubmission(plan, { planHash: "stale", mode: "approve", items: [] }, hash),
    (err) => err.statusCode === 409,
  );

  // Action outside allowedActions -> 400.
  assert.throws(
    () =>
      validateDecisionSubmission(
        plan,
        { planHash: hash, mode: "revise", items: [{ id: "remote-branch", selectedAction: "archive", comment: "" }] },
        hash,
      ),
    (err) => err.statusCode === 400,
  );
});

test("render CLI renders standalone snapshot and refuses overwriting plan input", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "cleanup-render-"));
  const planPath = path.join(root, "plan.json");
  const outputPath = path.join(root, "approval.html");
  try {
    await writeFile(planPath, JSON.stringify(samplePlan(), null, 2));
    const { stdout } = await execFileAsync(process.execPath, [renderCli, "--plan", planPath, "--output", outputPath]);
    const receipt = JSON.parse(stdout);
    assert.equal(receipt.revision, 1);
    assert.equal(receipt.itemCount, 5);
    assert.match(await readFile(outputPath, "utf8"), /PR #42 会话清理方案/);
    await assert.rejects(
      execFileAsync(process.execPath, [renderCli, "--plan", planPath, "--output", planPath]),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("approval service supports wait wakeups, SSE revision reload, offline receipt fallback, auth checks, and clean stop", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "cleanup-service-"));
  const files = {
    planPath: path.join(root, "plan.json"),
    outputPath: path.join(root, "approval.html"),
    decisionPath: path.join(root, "decision.json"),
    statePath: path.join(root, "service.json"),
  };
  let service;
  try {
    const planV1 = samplePlan();
    await writeFile(files.planPath, JSON.stringify(planV1, null, 2));
    service = await startApprovalService({ ...files, interval: 25 });
    const { url } = service.receipt;
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/$/);

    // State file is private (0o600).
    assert.equal((await stat(files.statePath)).mode & 0o777, 0o600);

    // Auth & security gates.
    assert.equal((await fetch(`${url}status`)).status, 403);
    assert.equal((await fetch(`${url}wait`)).status, 403);
    assert.equal((await fetch(`${url}stop`, { method: "POST" })).status, 403);
    assert.equal((await fetch(`${url}etc/passwd`)).status, 404);
    assert.equal(
      (
        await fetch(`${url}api/decision`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: "https://evil.example" },
          body: JSON.stringify({}),
        })
      ).status,
      403,
    );

    const statusV1 = await controlApprovalService("status", files.statePath);
    assert.equal(statusV1.revision, 1);
    const hashV1 = statusV1.planHash;

    // 1. Live wait wakeup on "revise" submission.
    const waitRevisePromise = waitForApprovalDecision({ statePath: files.statePath, timeoutMs: 5000 });
    await until(async () => (await controlApprovalService("status", files.statePath)).waiting === 1);

    const reviseRes = await fetch(`${url}api/decision`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        planHash: hashV1,
        revision: 1,
        mode: "revise",
        globalComment: "测试报告改为归档",
        items: [{ id: "test-report", selectedAction: "archive", comment: "需要留作回归基线" }],
      }),
    });
    assert.equal(reviseRes.status, 200);
    const reviseBody = await reviseRes.json();
    assert.equal(reviseBody.ok, true);
    assert.equal(reviseBody.mode, "revise");
    assert.equal(reviseBody.agentListening, true);

    const waitedRevise = await waitRevisePromise;
    assert.equal(waitedRevise.status, "decided");
    assert.equal(waitedRevise.decision.mode, "revise");
    assert.equal(waitedRevise.decision.changedCount, 1);
    assert.equal(waitedRevise.decision.commentCount, 2);

    const persistedDecision = JSON.parse(await readFile(files.decisionPath, "utf8"));
    assert.equal(persistedDecision.globalComment, "测试报告改为归档");

    // 2. Agent writes revised plan v2 -> SSE notifies browser & snapshot updates.
    const eventsRes = await fetch(`${url}events`);
    const reader = eventsRes.body.getReader();
    const initialChunk = new TextDecoder().decode((await reader.read()).value);
    assert.match(initialChunk, new RegExp(hashV1));

    const planV2 = samplePlan({ revision: 2, revisionNotes: "已按意见将测试报告默认调整为归档。" });
    planV2.items[3].defaultAction = "archive";
    await writeFile(`${files.planPath}.tmp`, JSON.stringify(planV2, null, 2));
    await rename(`${files.planPath}.tmp`, files.planPath);

    await until(async () => (await controlApprovalService("status", files.statePath)).revision === 2);
    const nextChunk = new TextDecoder().decode((await reader.read()).value);
    assert.match(nextChunk, /"revision":2/);
    await reader.cancel();

    assert.match(await (await fetch(url)).text(), /已按意见将测试报告默认调整为归档/);
    assert.match(await readFile(files.outputPath, "utf8"), /方案 v2/);

    // Stale v1 submission is rejected with 409.
    const staleRes = await fetch(`${url}api/decision`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ planHash: hashV1, mode: "approve", items: [] }),
    });
    assert.equal(staleRes.status, 409);

    // 3. No-waiter fallback persists decision, returns copyable receipt, and delivers immediately on later wait.
    const statusV2 = await controlApprovalService("status", files.statePath);
    const offlineApproveRes = await fetch(`${url}api/decision`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ planHash: statusV2.planHash, revision: 2, mode: "approve", globalComment: "", items: [] }),
    });
    const offlineApproveBody = await offlineApproveRes.json();
    assert.equal(offlineApproveBody.ok, true);
    assert.equal(offlineApproveBody.mode, "approve");
    assert.equal(offlineApproveBody.agentListening, false);
    assert.ok(offlineApproveBody.receiptCommand.includes(files.decisionPath));

    const lateWait = await waitForApprovalDecision({ statePath: files.statePath, timeoutMs: 2000 });
    assert.equal(lateWait.status, "decided");
    assert.equal(lateWait.decision.mode, "approve");

    // 4. Timeout returns cleanly when no new decision arrives.
    const timeoutResult = await waitForApprovalDecision({ statePath: files.statePath, timeoutMs: 150 });
    assert.equal(timeoutResult.status, "timeout");

    // 5. CLI stop shuts down instance and removes state file.
    const { stdout } = await execFileAsync(process.execPath, [serviceCli, "stop", "--state", files.statePath]);
    assert.equal(JSON.parse(stdout).stopping, true);
    await until(async () => {
      try {
        await readFile(files.statePath);
        return false;
      } catch {
        return true;
      }
    });
    await assert.rejects(fetch(url));
  } finally {
    await service?.close?.();
    await rm(root, { recursive: true, force: true });
  }
});
