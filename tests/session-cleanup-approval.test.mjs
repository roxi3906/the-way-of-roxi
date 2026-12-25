import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  computePlanHash,
  copy,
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
const clientScriptPath = new URL("../skills/session-cleanup/assets/cleanup-approval.js", import.meta.url).pathname;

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
      classificationReason: "宿主提供原生会话管理归档能力，仅支持通过工具归档会话或保留现状。",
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

// Minimal DOM stub to execute cleanup-approval.js behaviorally without browser dependencies.
const createMiniDom = ({ live = true, planHash = "hash-1", fetchImpl }) => {
  const docListeners = new Map();
  const byId = new Map();

  class MiniElement {
    constructor(tag, { id = "", classes = [], dataset = {}, text = "", hidden = false } = {}) {
      this.tagName = tag.toUpperCase();
      this.id = id;
      this.dataset = { ...dataset };
      this.textContent = text;
      this.value = "";
      this.hidden = hidden;
      this.disabled = false;
      this.open = false;
      this.style = {};
      this.parentElement = null;
      this.children = [];
      this.attributes = new Map();
      this.listeners = new Map();
      const set = new Set(classes);
      this.classList = {
        add: (...names) => names.forEach((n) => set.add(n)),
        remove: (...names) => names.forEach((n) => set.delete(n)),
        contains: (name) => set.has(name),
        toggle: (name, force) => (force === undefined ? (set.has(name) ? (set.delete(name), false) : (set.add(name), true)) : (force ? set.add(name) : set.delete(name), Boolean(force))),
      };
      if (id) byId.set(id, this);
    }
    appendChild(child) {
      if (child.parentElement) {
        child.parentElement.children = child.parentElement.children.filter((c) => c !== child);
      }
      child.parentElement = this;
      this.children.push(child);
      return child;
    }
    before() {}
    setAttribute(k, v) { this.attributes.set(k, String(v)); }
    getAttribute(k) { return this.attributes.get(k) ?? null; }
    addEventListener(type, fn) {
      const list = this.listeners.get(type) || [];
      list.push(fn);
      this.listeners.set(type, list);
    }
    click() {
      const event = { target: this, stopPropagation() {} };
      for (const fn of this.listeners.get("click") || []) fn(event);
    }
    matches(selector) {
      if (selector.startsWith("#")) return this.id === selector.slice(1);
      if (selector.startsWith(".")) return this.classList.contains(selector.slice(1));
      const attrMatch = selector.match(/^\[([a-z-]+)(?:="([^"]*)")?\]$/);
      if (attrMatch) {
        const camel = attrMatch[1].replace(/^data-/, "").replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        if (!(camel in this.dataset)) return false;
        return attrMatch[2] === undefined || this.dataset[camel] === attrMatch[2];
      }
      return this.tagName === selector.toUpperCase();
    }
    closest(selector) {
      let node = this;
      while (node) {
        if (node.matches(selector)) return node;
        node = node.parentElement;
      }
      return null;
    }
    querySelectorAll(selector) {
      const selectors = selector.split(",").map((s) => s.trim());
      const out = [];
      const walk = (node) => {
        for (const child of node.children) {
          if (selectors.some((s) => child.matches(s))) out.push(child);
          walk(child);
        }
      };
      walk(this);
      return out;
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    getBoundingClientRect() { return { top: 100 }; }
  }

  const root = new MiniElement("main", {
    dataset: { cleanupApp: "true", live: String(live), planHash, revision: "1" },
  });

  const makeStat = (group, initial) => {
    const el = new MiniElement("strong", { dataset: { statCount: group }, text: String(initial) });
    root.appendChild(el);
    return el;
  };
  const stats = {
    archive: makeStat("archive", 0),
    delete: makeStat("delete", 1),
    keep: makeStat("keep", 0),
    manual_sessions: makeStat("manual_sessions", 1),
  };

  const makeGroup = (groupId, title, hidden = false) => {
    const section = new MiniElement("section", { classes: ["action-group"], dataset: { actionGroup: groupId }, hidden });
    const head = new MiniElement("header", { classes: ["action-group-head"] });
    head.appendChild(new MiniElement("span", { classes: ["action-group-index"], text: "01" }));
    head.appendChild(new MiniElement("h2", { text: title }));
    head.appendChild(new MiniElement("span", { classes: ["action-group-count"], text: "0 项" }));
    const list = new MiniElement("ul", { classes: ["item-list"] });
    section.appendChild(head);
    section.appendChild(list);
    root.appendChild(section);
    return { section, list };
  };

  const groups = {
    archive: makeGroup("archive", "转移到主仓库私有目录归档", true),
    delete: makeGroup("delete", "直接删除", false),
    keep: makeGroup("keep", "保留现状", true),
    manual_sessions: makeGroup("manual_sessions", "不支持工具归档的会话（需手动处理）", false),
  };

  const makeRow = ({ id, defaultAction, defaultGroup, allowedActions, originalIndex }) => {
    const row = new MiniElement("li", {
      classes: ["cleanup-item"],
      dataset: { itemId: id, defaultAction, currentAction: defaultAction, defaultGroup, originalIndex: String(originalIndex) },
    });
    const btnGroup = new MiniElement("div", { classes: ["action-btn-group"] });
    const buttons = {};
    for (const action of allowedActions) {
      const btn = new MiniElement("button", { classes: ["action-icon-btn"], dataset: { action } });
      btnGroup.appendChild(btn);
      buttons[action] = btn;
    }
    row.appendChild(btnGroup);
    row.appendChild(new MiniElement("span", { classes: ["action-active-caption"] }));
    const hint = new MiniElement("div", { classes: ["action-confirm-hint"], hidden: true });
    row.appendChild(hint);
    row.appendChild(new MiniElement("span", { classes: ["pill-modified"], hidden: true }));
    row.appendChild(new MiniElement("button", { classes: ["note-toggle-btn"] }));
    const noteWrap = new MiniElement("div", { classes: ["item-note-wrap"], hidden: true });
    noteWrap.appendChild(new MiniElement("textarea", { classes: ["item-note-input"] }));
    row.appendChild(noteWrap);
    groups[defaultGroup].list.appendChild(row);
    return { row, buttons, hint };
  };

  const testRow = makeRow({
    id: "test-report",
    defaultAction: "delete",
    defaultGroup: "delete",
    allowedActions: ["archive", "delete", "keep"],
    originalIndex: 0,
  });
  const manualRow = makeRow({
    id: "session-unsupported",
    defaultAction: "keep",
    defaultGroup: "manual_sessions",
    allowedActions: ["keep"],
    originalIndex: 1,
  });

  const decisionBar = new MiniElement("div", { id: "decision-bar" });
  const decisionBarDefault = new MiniElement("div", { id: "decision-bar-default" });
  const summaryEl = new MiniElement("span", { id: "decision-summary-text" });
  const resetBtn = new MiniElement("button", { id: "reset-defaults-btn", hidden: true });
  const primaryBtn = new MiniElement("button", { id: "primary-decision-btn", dataset: { mode: "approve" } });
  const primaryLabel = new MiniElement("span", { id: "primary-decision-label", text: copy.zh.approveBtn });
  const primaryBadge = new MiniElement("span", { id: "primary-decision-badge", hidden: true });
  primaryBtn.appendChild(primaryLabel);
  primaryBtn.appendChild(primaryBadge);
  decisionBarDefault.appendChild(summaryEl);
  decisionBarDefault.appendChild(resetBtn);
  decisionBarDefault.appendChild(primaryBtn);

  const decisionBarReceipt = new MiniElement("div", { id: "decision-bar-receipt", hidden: true });
  const barReceiptTitle = new MiniElement("span", { id: "bar-receipt-title" });
  const barReceiptCode = new MiniElement("code", { id: "bar-receipt-code" });
  const barCopyReceiptBtn = new MiniElement("button", { id: "bar-copy-receipt-btn" });
  decisionBarReceipt.appendChild(barReceiptTitle);
  decisionBarReceipt.appendChild(barReceiptCode);
  decisionBarReceipt.appendChild(barCopyReceiptBtn);

  decisionBar.appendChild(decisionBarDefault);
  decisionBar.appendChild(decisionBarReceipt);
  root.appendChild(decisionBar);

  const feedbackBanner = new MiniElement("section", { id: "feedback-banner", hidden: true });
  feedbackBanner.appendChild(new MiniElement("span", { id: "feedback-title" }));
  root.appendChild(feedbackBanner);
  root.appendChild(new MiniElement("textarea", { id: "global-comment-input" }));

  const i18nEl = new MiniElement("script", {
    id: "cleanup-i18n",
    text: JSON.stringify({ ...copy.zh }),
  });

  const document = {
    querySelector: (sel) => (sel === "[data-cleanup-app]" ? root : root.querySelector(sel)),
    getElementById: (id) => byId.get(id) || null,
    createElement: (tag) => new MiniElement(tag),
    addEventListener: (type, fn) => {
      const list = docListeners.get(type) || [];
      list.push(fn);
      docListeners.set(type, list);
    },
    body: new MiniElement("body"),
  };

  const timers = [];
  const context = {
    document,
    window: { addEventListener() {} },
    navigator: {},
    location: { reload() {} },
    fetch: fetchImpl,
    getComputedStyle: () => ({ top: "3" }),
    requestAnimationFrame: (fn) => fn(),
    setTimeout: (fn, ms) => {
      const handle = { fn, ms, cleared: false };
      timers.push(handle);
      return handle;
    },
    clearTimeout: (handle) => { if (handle) handle.cleared = true; },
  };

  return {
    context,
    groups,
    stats,
    testRow,
    manualRow,
    primaryBtn,
    primaryLabel,
    primaryBadge,
    resetBtn,
    decisionBar,
    decisionBarDefault,
    decisionBarReceipt,
    barReceiptCode,
    i18nEl,
  };
};

test("renderer escapes untrusted HTML, separates live/offline CSP scripts, scopes buttons by capability, and avoids double-counting manual sessions", () => {
  const plan = samplePlan();
  plan.items[0].title = '<script>alert("xss")</script>架构设计';
  const htmlOffline = renderCleanupApprovalHtml(plan, { live: false });
  const htmlLive = renderCleanupApprovalHtml(plan, { live: true });

  // Theme & security invariants
  assert.match(htmlOffline, /--marrs:\s*#008c8c/i);
  assert.match(htmlOffline, /&lt;script&gt;alert\(&quot;xss&quot;\)&lt;\/script&gt;/);
  assert.doesNotMatch(htmlOffline, /<script>alert\("xss"\)<\/script>/);
  assert.doesNotMatch(htmlOffline, /EventSource/);
  assert.match(htmlOffline, /connect-src 'none'/);
  assert.match(htmlLive, /EventSource/);
  assert.match(htmlLive, /connect-src 'self'/);
  assert.doesNotMatch(htmlOffline, /<select\b/);
  assert.doesNotMatch(htmlOffline, /LOW · 低风险|MEDIUM · 中风险|HIGH · 高风险/);

  // Top stat pills count manual_sessions separately without double-counting under keep.
  assert.match(htmlOffline, /data-stat-count="keep">0<\/strong>/);
  assert.match(htmlOffline, /data-stat-count="manual_sessions">1<\/strong>/);

  // Tag ordering: modified -> pure English risk -> session name -> session tool -> category.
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

  // Capability-scoped button rendering: sessions omit unsupported repo archive; branches omit unsupported archive.
  const sessionBtns = sessionRow.match(/<div class="action-btn-group"[\s\S]*?<\/div>/)?.[0] || "";
  assert.equal((sessionBtns.match(/class="action-icon-btn/g) || []).length, 2);
  assert.match(sessionBtns, /data-action="archive_session"/);
  assert.match(sessionBtns, /data-action="keep"/);
  assert.doesNotMatch(sessionBtns, /data-action="archive"/);

  const manualSection =
    htmlOffline.match(/<section class="action-group" data-action-group="manual_sessions"[\s\S]*?<\/section>/)?.[0] || "";
  assert.match(manualSection, /data-item-id="session-unsupported"/);

  const branchBlock = htmlOffline.match(/data-item-id="remote-branch"[\s\S]*?<\/div>\s*<span class="action-active-caption"/)?.[0] || "";
  assert.equal((branchBlock.match(/class="action-icon-btn/g) || []).length, 2);
  assert.doesNotMatch(branchBlock, /data-action="archive"/);

  // English rendering works cleanly via the single embedded i18n JSON block.
  const enHtml = renderCleanupApprovalHtml(samplePlan({ language: "en" }), { live: false });
  assert.match(enHtml, /Approve &amp; Execute Cleanup/);
  assert.match(enHtml, /"reviseBtn":"Adjust Plan"/);
});

test("client script enforces two-click confirmation, instant group transfer, accurate manual_sessions counts, reset, and timeout receipt replacement", async () => {
  const scriptSource = await readFile(clientScriptPath, "utf8");
  const dom = createMiniDom({
    live: true,
    planHash: "hash-1",
    fetchImpl: async () => ({
      status: 200,
      ok: true,
      json: async () => ({
        ok: true,
        mode: "approve",
        agentListening: false,
        receiptCommand: "READ /tmp/decision.json",
      }),
    }),
  });

  vm.runInNewContext(scriptSource, dom.context);

  // Initial counts separate manual_sessions (1) from keep (0).
  assert.equal(dom.stats.delete.textContent, "1");
  assert.equal(dom.stats.archive.textContent, "0");
  assert.equal(dom.stats.keep.textContent, "0");
  assert.equal(dom.stats.manual_sessions.textContent, "1");
  assert.equal(dom.primaryBtn.dataset.mode, "approve");

  // First click arms the button and shows hint without moving the row or changing CTA.
  dom.testRow.buttons.archive.click();
  assert.equal(dom.testRow.buttons.archive.classList.contains("is-armed"), true);
  assert.equal(dom.testRow.hint.hidden, false);
  assert.equal(dom.testRow.row.parentElement, dom.groups.delete.list);
  assert.equal(dom.primaryBtn.dataset.mode, "approve");

  // Second click confirms: row immediately moves out of delete into archive, stats & CTA flip.
  dom.testRow.buttons.archive.click();
  assert.equal(dom.testRow.buttons.archive.classList.contains("is-armed"), false);
  assert.equal(dom.testRow.hint.hidden, true);
  assert.equal(dom.testRow.row.parentElement, dom.groups.archive.list);
  assert.equal(dom.groups.delete.section.hidden, true);
  assert.equal(dom.groups.archive.section.hidden, false);
  assert.equal(dom.stats.archive.textContent, "1");
  assert.equal(dom.stats.delete.textContent, "0");
  assert.equal(dom.primaryBtn.dataset.mode, "revise");
  assert.equal(dom.primaryLabel.textContent, copy.zh.reviseBtn);
  assert.equal(dom.primaryBadge.textContent, "1");

  // Reset restores original group, counts, and approve button.
  dom.resetBtn.click();
  assert.equal(dom.testRow.row.parentElement, dom.groups.delete.list);
  assert.equal(dom.manualRow.row.parentElement, dom.groups.manual_sessions.list);
  assert.equal(dom.stats.delete.textContent, "1");
  assert.equal(dom.stats.keep.textContent, "0");
  assert.equal(dom.stats.manual_sessions.textContent, "1");
  assert.equal(dom.primaryBtn.dataset.mode, "approve");

  // Submitting when agentListening === false replaces bottom approve button with receipt bar.
  dom.primaryBtn.click();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(dom.decisionBarDefault.hidden, true);
  assert.equal(dom.decisionBarReceipt.hidden, false);
  assert.equal(dom.decisionBar.classList.contains("is-timeout-receipt"), true);
  assert.equal(dom.barReceiptCode.textContent, "READ /tmp/decision.json");
});

test("schema validator rejects unsafe URLs, disallowed defaults, executable blocked items, and unsupported archive_session", () => {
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

  assert.throws(
    () =>
      validateDecisionSubmission(
        plan,
        { planHash: hash, mode: "approve", globalComment: "请改成保留", items: [] },
        hash,
      ),
    /revise mode/,
  );
  assert.throws(
    () => validateDecisionSubmission(plan, { planHash: "stale", mode: "approve", items: [] }, hash),
    (err) => err.statusCode === 409,
  );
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

test("approval service handles wait wakeups, SSE updates, malformed-plan recovery, reuse, payload limits, CLI wait, and clean stop", async () => {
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
    assert.equal((await stat(files.statePath)).mode & 0o777, 0o600);

    // Duplicate start reuses running instance.
    const reused = await startApprovalService({ ...files, interval: 25 });
    assert.equal(reused.receipt.reused, true);
    assert.equal(reused.receipt.url, url);

    // Auth, bad JSON (400), oversized body (413), and cross-origin gates.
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
    assert.equal(
      (await fetch(`${url}api/decision`, { method: "POST", body: "{invalid" })).status,
      400,
    );
    assert.equal(
      (await fetch(`${url}api/decision`, { method: "POST", body: "x".repeat(1024 * 1024 + 16) })).status,
      413,
    );

    const statusV1 = await controlApprovalService("status", files.statePath);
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
    assert.equal(reviseBody.agentListening, true);
    const waitedRevise = await waitRevisePromise;
    assert.equal(waitedRevise.status, "decided");
    assert.equal(waitedRevise.decision.mode, "revise");
    assert.equal(JSON.parse(await readFile(files.decisionPath, "utf8")).globalComment, "测试报告改为归档");

    // 2. Corrupted plan.json retains last valid HTML and recovers when fixed.
    await writeFile(files.planPath, "{broken");
    await until(async () => Boolean((await controlApprovalService("status", files.statePath)).error));
    assert.match(await (await fetch(url)).text(), /PR #42 会话清理方案/);

    const eventsRes = await fetch(`${url}events`);
    const reader = eventsRes.body.getReader();
    await reader.read();

    const planV2 = samplePlan({ revision: 2, revisionNotes: "已按意见将测试报告默认调整为归档。" });
    planV2.items[3].defaultAction = "archive";
    await writeFile(`${files.planPath}.tmp`, JSON.stringify(planV2, null, 2));
    await rename(`${files.planPath}.tmp`, files.planPath);

    await until(async () => {
      const s = await controlApprovalService("status", files.statePath);
      return s.revision === 2 && !s.error;
    });
    const nextChunk = new TextDecoder().decode((await reader.read()).value);
    assert.match(nextChunk, /"revision":2/);
    await reader.cancel();
    assert.match(await readFile(files.outputPath, "utf8"), /方案 v2/);

    // Stale v1 submission gets 409.
    assert.equal(
      (
        await fetch(`${url}api/decision`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ planHash: hashV1, mode: "approve", items: [] }),
        })
      ).status,
      409,
    );

    // 3. No-waiter fallback persists decision, returns receipt, and CLI `wait` picks it up immediately.
    const statusV2 = await controlApprovalService("status", files.statePath);
    const offlineApproveBody = await (
      await fetch(`${url}api/decision`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planHash: statusV2.planHash, revision: 2, mode: "approve", globalComment: "", items: [] }),
      })
    ).json();
    assert.equal(offlineApproveBody.agentListening, false);
    assert.ok(offlineApproveBody.receiptCommand.includes(files.decisionPath));

    const cliWait = JSON.parse(
      (await execFileAsync(process.execPath, [serviceCli, "wait", "--state", files.statePath, "--timeout", "2"])).stdout,
    );
    assert.equal(cliWait.status, "decided");
    assert.equal(cliWait.decision.mode, "approve");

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
