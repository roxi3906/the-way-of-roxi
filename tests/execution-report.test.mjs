import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import test from "node:test";
import {
  formatJourneyCopyText,
  inlineJourneyMedia,
  renderExecutionReport as render,
} from "../skills/auto-develop/scripts/render-execution-report.mjs";

const rendererUrl = new URL("../skills/auto-develop/scripts/render-execution-report.mjs", import.meta.url);

function fixture() {
  const decision = {
    id: "D-01", type: "implementation", title: "Render safely",
    createdAt: "2026-09-07T10:00:00+08:00", parentId: "", trigger: "A report is requested",
    evidence: ["Reviewed the current contract"],
    options: [{ id: "O-1", label: "Static HTML", description: "Works offline", recommended: true }],
    recommendation: "O-1", selection: "O-1", reason: "Keep output portable",
    risk: { level: "low", description: "No external resources" },
    reversibility: "Regenerate the report", userInvolvement: "Authorized",
    outcome: { status: "Implemented", evidence: ["Rendering verified"], updatedAt: "2026-09-07T10:01:00+08:00" },
  };
  return {
    ledger: {
      schemaVersion: 1, session: { id: "session-1", name: "Report", language: "en" },
      task: { summary: "HTML execution report", ledgerPath: "/tmp/report-decision-tree.json" },
      decisions: [decision, { ...structuredClone(decision), id: "D-01.1", parentId: "D-01", title: "Escape content" }],
    },
    report: {
      status: "completed", summary: "Acceptance criteria passed",
      startedAt: "2026-09-07T10:00:00+08:00", endedAt: "2026-09-07T02:02:05+00:00",
      context: [{ label: "Task branch", value: "codex/report" }],
      stages: [{ title: "Compatibility check", summary: "Original schema retained", evidence: ["Schema validation passed"] }],
      reviews: [{ severity: "P2", finding: "Unsafe report content", fix: "Escape all values", verification: "Injection case passed", status: "fixed", evidence: ["D-01.1"] }],
      reviewSummary: "Re-review clean",
      verification: [{ command: "node --test", result: "2 passed" }],
      pr: { url: "https://example.invalid/pull/42", state: "draft", base: "main", head: "codex/report" },
      records: ["Validation status: passed after fixes."],
    },
  };
}

test("HTML report renders all decisions and evidence without modifying the ledger", () => {
  const { ledger, report } = fixture();
  const before = JSON.stringify(ledger);
  const html = render(ledger, report);
  assert.equal(JSON.stringify(ledger), before);
  assert.match(html, /2m 5s/);
  assert.match(html, /https:\/\/example.invalid\/pull\/42/);
  for (const decision of ledger.decisions) {
    assert.equal(html.split(`data-decision-id="${decision.id}"`).length - 1, 1);
    assert.ok(html.includes(decision.createdAt));
  }
  for (const value of ["Schema validation passed", "Escape all values", "Injection case passed", "Validation status: passed after fixes."]) {
    assert.ok(html.includes(value), value);
  }
  assert.ok(html.indexOf('id="overview"') < html.indexOf('id="stages"'));
  assert.ok(html.indexOf('id="stages"') < html.indexOf('id="review"'));
  assert.ok(html.indexOf('id="review"') < html.indexOf('id="decisions"'));
});

test("legacy reports without tracking items retain inline content and outline-only navigation", () => {
  const { ledger, report } = fixture();
  const html = render(ledger, report);
  assert.doesNotMatch(html, /<(?:details|summary|button|input|select|table)\b/i);
  const outline = html.match(/<nav class="decision-outline"[\s\S]*?<\/nav>/)?.[0];
  assert.ok(outline);
  assert.doesNotMatch(html.replace(outline, ""), /<a\b/i);
  assert.doesNotMatch(html, /\b(?:tabindex|onclick|onmouseover|hidden)=/i);
  for (const value of ["codex/report", ledger.task.ledgerPath, report.records[0], report.pr.url]) {
    assert.ok(html.includes(value), value);
  }
});

test("outline links every decision to a unique local target and preserves child ordering", () => {
  const { ledger, report } = fixture();
  const html = render(ledger, report);
  const outline = html.match(/<nav class="decision-outline"[\s\S]*?<\/nav>/)?.[0] || "";
  const links = [...outline.matchAll(/href="#([^"]+)"/g)];
  assert.equal(links.length, ledger.decisions.length);
  assert.equal(new Set(links.map(link => link[1])).size, links.length);
  links.forEach(([_, target], index) => {
    assert.equal(html.split(`id="${target}"`).length - 1, 1);
    assert.ok(outline.includes(ledger.decisions[index].title));
    assert.ok(outline.includes(ledger.decisions[index].id));
  });
  assert.match(outline, /--depth:1/);
  assert.match(outline, /aria-label="D-01\.1 Escape content, Parent decision D-01"/);
  const empty = render({ ...ledger, decisions: [] }, { ...report, status: "paused" });
  assert.doesNotMatch(empty, /<nav class="decision-outline"/);
});

test("overview and review preserve repository metadata and recorded event times", () => {
  const { ledger, report } = fixture();
  Object.assign(report, { repository: "owner/project", workdir: "/absolute/task-worktree", analysis: "Verified task analysis", branch: "codex/task", reviewedAt: "2026-09-07T10:02:00+08:00" });
  report.pr.number = 42;
  Object.assign(report.reviews[0], { reviewedAt: "2026-09-07T10:00:30+08:00", fixedAt: "2026-09-07T10:01:00+08:00", verifiedAt: "2026-09-07T10:01:30+08:00" });
  const html = render(ledger, report);
  for (const value of [report.repository, report.workdir, report.analysis, report.branch, "#42", report.reviewedAt, report.reviews[0].reviewedAt, report.reviews[0].fixedAt, report.reviews[0].verifiedAt]) assert.ok(html.includes(value), value);
  assert.throws(() => render(ledger, { ...report, workdir: "relative/path" }), /workdir/);
  report.reviews[0].fixedAt = "2026-09-07T09:00:00+08:00";
  assert.throws(() => render(ledger, report), /time/i);
});

test("in-progress reports and live enhancement do not imply completed delivery", () => {
  const { ledger, report } = fixture();
  report.status = "running";
  delete report.pr;
  ledger.decisions[0].selection = "";
  const html = render(ledger, report, { live: true });
  assert.match(html, /In progress/);
  assert.match(html, /connect-src 'self'/);
  assert.match(html, /EventSource/);
  assert.doesNotMatch(render(ledger, report), /EventSource/);
});

test("report permits only its bundled sticky-shadow script via a CSP hash", () => {
  const { ledger, report } = fixture();
  const html = render(ledger, report);
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1);
  const hash = createHash("sha256").update(scripts[0][1]).digest("base64");
  assert.ok(html.includes(`script-src 'sha256-${hash}'`));
  assert.doesNotMatch(html, /script-src 'unsafe-inline'/);
});

test("timeline distinguishes recommended options from a different actual selection", () => {
  const { ledger, report } = fixture();
  ledger.decisions[0].options.push({ id: "O-2", label: "Alternate path", description: "Chosen for deployment constraints", recommended: false });
  ledger.decisions[0].selection = "O-2";
  const html = render(ledger, report);
  const firstNode = html.split('data-decision-id="D-01"')[1].split('data-decision-id="D-01.1"')[0];
  assert.match(firstNode, /class="decision-option recommended"[^>]*data-option-id="O-1"/);
  assert.match(firstNode, /class="decision-option"[^>]*data-option-id="O-2"/);
  assert.match(firstNode, /Recommended/);
  assert.match(firstNode, /Selected/);
  const recommendedOption = firstNode.split('data-option-id="O-1"')[1].split('</li>')[0];
  const selectedOption = firstNode.split('data-option-id="O-2"')[1].split('</li>')[0];
  assert.doesNotMatch(recommendedOption, /selection-explanation/);
  assert.match(selectedOption, /class="selection-explanation"/);
  assert.ok(selectedOption.indexOf("Keep output portable") > selectedOption.indexOf("Chosen for deployment constraints"));
  assert.equal(firstNode.split("Keep output portable").length - 1, 1);
  assert.match(html, /data-parent-id="D-01"/);
  assert.ok(html.indexOf('data-decision-id="D-01"') < html.indexOf('data-decision-id="D-01.1"'));
  for (const value of ["A report is requested", "Reviewed the current contract", "Keep output portable", "No external resources", "Regenerate the report", "Authorized", "Implemented", "Rendering verified", "2026-09-07T10:01:00+08:00"]) {
    assert.ok(firstNode.includes(value), value);
  }
});

test("timeline exposes ledger metadata and every option with timestamps above its title", () => {
  const { ledger, report } = fixture();
  ledger.session.id = "session-visible-73";
  ledger.session.name = "Complete audit session";
  ledger.decisions[0].type = "compatible_report_strategy";
  ledger.decisions[0].options.push(
    { id: "O-2", label: "Second option", description: "Second complete description", recommended: false },
    { id: "O-3", label: "Third option", description: "Third complete description", recommended: false },
  );
  const html = render(ledger, report);
  for (const value of [ledger.session.id, ledger.session.name, ledger.decisions[0].type, "Second complete description", "Third complete description"]) {
    assert.ok(html.includes(value), value);
  }
  const node = html.split('data-decision-id="D-01"')[1].split('data-decision-id="D-01.1"')[0];
  assert.equal((node.match(/data-option-id=/g) || []).length, 3);
  assert.ok(node.indexOf(ledger.decisions[0].createdAt) < node.indexOf(`<h3>${ledger.decisions[0].title}</h3>`));
  assert.ok(node.indexOf(ledger.decisions[0].outcome.updatedAt) < node.indexOf(`<h3>${ledger.decisions[0].title}</h3>`));
});

test("report text stays inert and PR links accept only HTTP(S)", () => {
  const { ledger, report } = fixture();
  report.summary = '</script><img src=x onerror="alert(1)">';
  ledger.decisions[0].reason = "<svg onload=alert(1)>";
  const html = render(ledger, report);
  assert.ok(html.includes("&lt;img"));
  assert.ok(!html.includes("<img"));
  assert.ok(!html.includes("<svg"));
  report.pr.url = "javascript:alert(1)";
  assert.throws(() => render(ledger, report), /PR URL/);
});

test("tracking links appear beside their parent, milestone and review in live and offline reports", () => {
  const { ledger, report } = fixture();
  const item = (title, id) => ({ platform: "TAPD", title, status: "In progress", url: `https://tracker.example.invalid/item/${id}?view=detail&from=report` });
  report.trackingItems = [item("Delivery parent", 1)];
  report.stages[0].trackingItems = [item("Compatibility matrix", 2)];
  report.reviews[0].trackingItems = [item("Review remediation", 3)];
  const before = JSON.stringify({ ledger, report });
  for (const live of [false, true]) {
    const html = render(ledger, report, { live });
    for (const [section, title, id] of [["overview", "Delivery parent", 1], ["stages", "Compatibility matrix", 2], ["review", "Review remediation", 3]]) {
      const content = html.split(`<section id="${section}">`)[1].split("</section>")[0];
      assert.match(content, new RegExp(`<a href="https://tracker\\.example\\.invalid/item/${id}\\?view=detail&amp;from=report"[^>]*>${title}</a>`));
      assert.match(content, /TAPD/);
      assert.match(content, /In progress/);
    }
  }
  assert.equal(JSON.stringify({ ledger, report }), before);
});

test("summary identifies the parent and key nodes link child workflow states", () => {
  const { ledger, report } = fixture();
  ledger.session.language = "zh-CN";
  const item = { platform: "TAPD", title: "已绑定任务", status: "验证中", url: "https://tracker.example.invalid/work/42" };
  report.trackingItems = [item];
  report.stages[0].trackingItems = [item];
  report.reviews[0].trackingItems = [item];
  report.decisionTracking = [{ decisionId: "D-01.1", trackingItems: [item] }];
  const before = JSON.stringify(ledger);
  const html = render(ledger, report);
  const overview = html.split('<section id="overview">')[1].split("</section>")[0];
  assert.ok(overview.indexOf("父任务") > overview.indexOf(report.summary));
  assert.ok(overview.indexOf("父任务") < overview.indexOf('class="overview-context"'));
  for (const section of ["stages", "review"]) {
    const content = html.split(`<section id="${section}">`)[1].split("</section>")[0];
    assert.match(content, /关联子任务/);
    assert.match(content, /流转状态/);
    assert.match(content, /<a href="https:\/\/tracker\.example\.invalid\/work\/42"[^>]*>验证中<\/a>/);
  }
  const parentDecision = html.split('data-decision-id="D-01"')[1].split('data-decision-id="D-01.1"')[0];
  const childDecision = html.split('data-decision-id="D-01.1"')[1].split('</li>')[0];
  assert.doesNotMatch(parentDecision, /已绑定任务/);
  assert.match(childDecision, /关联子任务/);
  assert.match(childDecision, /流转状态/);
  assert.equal(JSON.stringify(ledger), before);
});

test("decision tracking rejects unknown or duplicate identities and unsafe item links", () => {
  const { ledger, report } = fixture();
  const binding = { decisionId: "D-missing", trackingItems: [] };
  report.decisionTracking = [binding];
  assert.throws(() => render(ledger, report), /decision tracking/i);
  binding.decisionId = "D-01";
  report.decisionTracking = [binding, binding];
  assert.throws(() => render(ledger, report), /decision tracking/i);
  report.decisionTracking = [binding];
  binding.trackingItems = [{ platform: "Tracker", title: "Unsafe", status: "Active", url: "javascript:alert(1)" }];
  assert.throws(() => render(ledger, report), /tracking.*URL/i);
  report.decisionTracking = {};
  assert.throws(() => render(ledger, report), /decisionTracking/i);
});

test("tracking link validation rejects unsafe URLs and keeps unavailable links honest", () => {
  const { ledger, report } = fixture();
  const item = { platform: "Tracker", title: '<img src=x onerror="alert(1)">', status: "Blocked", url: "" , reason: "Link lookup failed" };
  for (const owner of [report, report.stages[0], report.reviews[0]]) {
    owner.trackingItems = [item];
    for (const url of ["javascript:alert(1)", "data:text/html,evil", "//tracker.invalid/42", "https://user:secret@tracker.invalid/42", "not a URL"]) {
      item.url = url;
      assert.throws(() => render(ledger, report), /tracking.*URL/i);
    }
    item.url = "";
    const html = render(ledger, report);
    assert.match(html, /Link lookup failed/);
    assert.match(html, /&lt;img/);
    assert.doesNotMatch(html, /<img|href=""/);
    delete item.reason;
    assert.throws(() => render(ledger, report), /tracking.*reason/i);
    item.reason = "Link lookup failed";
    delete owner.trackingItems;
  }
});

test("pauses and missing timestamps do not fabricate success or elapsed time", () => {
  const { ledger, report } = fixture();
  report.status = "paused";
  report.summary = "PR service unavailable; retry after recovery";
  report.startedAt = "";
  report.endedAt = "";
  delete report.pr;
  report.stages = [];
  report.reviews = [];
  report.reviewSummary = "Review has not started";
  ledger.decisions[1].selection = "";
  ledger.decisions[1].outcome.status = "";
  const html = render(ledger, report);
  assert.match(html, /Paused/);
  assert.match(html, /Not recorded/);
  assert.match(html, /Not created/);
  assert.match(html, /Pending/);
  const pendingNode = html.split('data-decision-id="D-01.1"')[1];
  assert.doesNotMatch(pendingNode, /class="selection-explanation"/);
  assert.ok(pendingNode.includes(ledger.decisions[1].reason));
  assert.ok(!html.includes("2m 5s"));
  assert.throws(() => render(ledger, { ...report, status: "completed" }), /incomplete decision/);
});

test("invalid timestamps, schemas and parent references fail before rendering", () => {
  const { ledger, report } = fixture();
  assert.throws(() => render(ledger, { ...report, endedAt: "2026-09-07T09:00:00+08:00" }), /time/i);
  assert.throws(() => render(ledger, { ...report, startedAt: "yesterday" }), /time/i);
  assert.throws(() => render({ ...ledger, elapsed: 5 }, report), /fixed root keys/);
  ledger.decisions[1].parentId = "missing";
  assert.throws(() => render(ledger, report), /parent/i);
});

test("completed decisions require recorded outcome evidence and update time", () => {
  for (const patch of [{ evidence: [] }, { updatedAt: "" }]) {
    const { ledger, report } = fixture();
    Object.assign(ledger.decisions[0].outcome, patch);
    assert.throws(() => render(ledger, report), /incomplete decision/);
  }
});

test("nonexistent calendar dates cannot become plausible elapsed time", () => {
  const { ledger, report } = fixture();
  for (const startedAt of ["2026-02-30T10:00:00+08:00", "2025-02-29T10:00:00+08:00", "2026-04-31T10:00:00+08:00", "2026-09-06T24:00:00+08:00"]) {
    assert.throws(() => render(ledger, { ...report, startedAt, endedAt: "2026-09-07T10:00:00+08:00" }), /time/i);
  }
  assert.match(render(ledger, { ...report, startedAt: "2024-02-29T10:00:00+08:00", endedAt: "2024-02-29T10:01:00+08:00" }), /1m 0s/);
});

test("CLI reads real inputs, writes standalone HTML and leaves source bytes intact", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "execution-report-"));
  try {
    const { ledger, report } = fixture();
    ledger.task.ledgerPath = path.join(root, "report-decision-tree.json");
    const reportPath = path.join(root, "report.json");
    const output = path.join(root, "report.html");
    const original = JSON.stringify(ledger);
    await writeFile(ledger.task.ledgerPath, original);
    await writeFile(reportPath, JSON.stringify(report));
    const { stdout } = await promisify(execFile)(process.execPath, [rendererUrl.pathname, "--ledger", ledger.task.ledgerPath, "--report", reportPath, "--output", output]);
    assert.equal(JSON.parse(stdout).reportPath, output);
    assert.equal(await readFile(ledger.task.ledgerPath, "utf8"), original);
    const html = await readFile(output, "utf8");
    assert.match(html, /<!doctype html>/i);
    assert.doesNotMatch(html, /<(?:script|link)[^>]+(?:src|href)=/);
    await assert.rejects(promisify(execFile)(process.execPath, [rendererUrl.pathname, "--ledger", ledger.task.ledgerPath, "--report", reportPath, "--output", ledger.task.ledgerPath]));
    assert.equal(await readFile(ledger.task.ledgerPath, "utf8"), original);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

const TINY_PNG_DATA_URI = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const TINY_MP4_DATA_URI = "data:video/mp4;base64,AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDE=";

function journeyFixture() {
  return [
    {
      id: "J-01",
      title: "提交报销单并完成多级审批",
      source: "external",
      sourceDetail: "会话提供：expense-approval-design.md + 实施方案 §2.1",
      status: "passed",
      entryPath: "/expenses/new -> /expenses/EXP-01",
      specFile: "tests/e2e/expense-approval.spec.ts",
      verifiedAt: "2026-12-10T09:18:42+08:00",
      steps: [
        { action: "进入新建报销单", result: "表单初始化完成" },
        {
          action: "提交并完成多级审批",
          result: "状态变为已通过",
          screenshots: [
            {
              src: TINY_PNG_DATA_URI,
              caption: "链路完成态截图",
              checkpoint: "完成态",
              viewport: "1440x900",
              capturedAt: "2026-12-10T09:18:42+08:00",
            },
          ],
        },
      ],
      video: {
        src: TINY_MP4_DATA_URI,
        poster: TINY_PNG_DATA_URI,
        title: "审批流转录屏",
        reason: "包含异步状态轮询与提示过渡，单张静态截图不足以展示。",
        capturedAt: "2026-12-10T09:18:42+08:00",
      },
    },
    {
      id: "J-02",
      title: "断网刷新后自动恢复草稿",
      source: "internal",
      sourceDetail: "基于简要需求由 auto-develop 整理",
      status: "passed",
      entryPath: "/expenses/new",
      specFile: "tests/e2e/draft-recovery.spec.ts",
      verifiedAt: "2026-12-10T09:19:40+08:00",
      steps: [
        {
          action: "断网并刷新页面",
          result: "草稿完整恢复",
          screenshots: [{ src: TINY_PNG_DATA_URI, caption: "恢复完成态" }],
        },
      ],
    },
  ];
}

test("user journeys render as chapter 02 with external/internal tags, collapsed screenshots, copy button, and conditional video", () => {
  const { ledger, report } = fixture();
  ledger.session.language = "zh-CN";
  report.userJourneys = journeyFixture();
  const html = render(ledger, report);

  assert.ok(html.indexOf('id="overview"') < html.indexOf('id="journeys"'));
  assert.ok(html.indexOf('id="journeys"') < html.indexOf('id="stages"'));
  assert.match(html, /<span class="section-number">02<\/span>用户旅程/);
  assert.match(html, /<span class="section-number">03<\/span>有价值的中间阶段/);
  assert.match(html, /<span class="section-number">04<\/span>代码审查与修复/);
  assert.match(html, /<span class="section-number">05<\/span>决策树/);
  assert.match(html, /class="overview-journeys"/);
  assert.match(html, /href="#journeys"/);
  assert.match(html, /class="badge source-external">外部<\/span>/);
  assert.match(html, /class="badge source-internal">内部<\/span>/);

  // Copy button immediately follows each journey title with parent chapter + journey ID + title
  assert.equal(
    formatJourneyCopyText({ chapterNumber: "02", chapterTitle: "用户旅程", id: "J-01", title: "提交报销单并完成多级审批" }),
    "02 用户旅程 / J-01 提交报销单并完成多级审批",
  );
  assert.match(
    html,
    /<h3>提交报销单并完成多级审批<\/h3><button type="button" class="journey-copy-btn" data-copy-journey="02 用户旅程 \/ J-01 提交报销单并完成多级审批"/,
  );
  assert.match(
    html,
    /<h3>断网刷新后自动恢复草稿<\/h3><button type="button" class="journey-copy-btn" data-copy-journey="02 用户旅程 \/ J-02 断网刷新后自动恢复草稿"/,
  );

  // Per-step screenshots start collapsed by default
  assert.match(html, /data-step-toggle aria-expanded="false"/);
  assert.match(html, /class="journey-step-panel" id="journey-1-step-2-panel" hidden/);
  assert.match(html, /id="journey-lightbox"/);

  // Video renders only on J-01, omitted on J-02
  const j1Block = html.split('data-journey-id="J-01"')[1].split('data-journey-id="J-02"')[0];
  const j2Block = html.split('data-journey-id="J-02"')[1].split('</section>')[0];
  assert.match(j1Block, /<video controls/);
  assert.match(j1Block, /包含异步状态轮询与提示过渡/);
  assert.doesNotMatch(j2Block, /<video/);

  // CSP includes tight data-only img-src and media-src plus exact script hash
  assert.match(html, /img-src data:; media-src data:;/);
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1);
  const hash = createHash("sha256").update(scripts[0][1]).digest("base64");
  assert.ok(html.includes(`script-src 'sha256-${hash}'`));
});

test("user journeys validate sources, statuses, media URLs, and honest fallback requirements", () => {
  const { ledger, report } = fixture();
  report.userJourneys = journeyFixture();

  // Invalid source rejected
  const badSource = structuredClone(report);
  badSource.userJourneys[0].source = "manual";
  assert.throws(() => render(ledger, badSource), /journey source/i);

  // Duplicate IDs rejected
  const dupId = structuredClone(report);
  dupId.userJourneys[1].id = "J-01";
  assert.throws(() => render(ledger, dupId), /Duplicate user journey id/);

  // Non-passed journey requires fallbackReason; failed journey blocked on completed report
  const pendingWithoutReason = structuredClone(report);
  pendingWithoutReason.userJourneys[0].status = "pending";
  assert.throws(() => render(ledger, pendingWithoutReason), /fallbackReason/);
  pendingWithoutReason.userJourneys[0].fallbackReason = "Headless browser unavailable in CI.";
  assert.match(render(ledger, pendingWithoutReason), /Headless browser unavailable in CI\./);

  const failedOnCompleted = structuredClone(report);
  failedOnCompleted.userJourneys[0].status = "failed";
  failedOnCompleted.userJourneys[0].fallbackReason = "Checkout assertion failed";
  assert.throws(() => render(ledger, failedOnCompleted), /failed user journeys/i);

  // Unsafe image and video sources rejected
  for (const unsafeSrc of ["javascript:alert(1)", "data:text/html;base64,PGh0bWw+", "https://user:pass@example.invalid/a.png", "file:///etc/passwd"]) {
    const badImg = structuredClone(report);
    badImg.userJourneys[0].steps[1].screenshots[0].src = unsafeSrc;
    assert.throws(() => render(ledger, badImg), /journey image source/i);
  }
  const badVideo = structuredClone(report);
  badVideo.userJourneys[0].video.src = "javascript:alert(1)";
  assert.throws(() => render(ledger, badVideo), /journey video source/i);

  // Escaping protects against HTML injection in journey titles and provenance
  const xssReport = structuredClone(report);
  xssReport.userJourneys[0].title = '<img src=x onerror="alert(1)">';
  const html = render(ledger, xssReport);
  assert.ok(html.includes("&lt;img"));
  assert.doesNotMatch(html, /onerror="alert\(1\)"/);
});

test("inlineJourneyMedia embeds local private media into data URIs and blocks path traversal", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "journey-media-"));
  const outside = await mkdtemp(path.join(os.tmpdir(), "journey-outside-"));
  try {
    const pngBytes = Buffer.from(TINY_PNG_DATA_URI.split(",")[1], "base64");
    const mp4Bytes = Buffer.from(TINY_MP4_DATA_URI.split(",")[1], "base64");
    await writeFile(path.join(root, "j01.png"), pngBytes);
    await writeFile(path.join(root, "j01.mp4"), mp4Bytes);
    await writeFile(path.join(outside, "secret.png"), pngBytes);

    const { ledger, report } = fixture();
    report.userJourneys = journeyFixture();
    report.userJourneys[0].steps[1].screenshots[0].src = "j01.png";
    report.userJourneys[0].video.src = "j01.mp4";
    report.userJourneys[0].video.poster = "j01.png";
    const before = JSON.stringify(report);

    const inlined = await inlineJourneyMedia(report, { baseDir: root });
    assert.equal(JSON.stringify(report), before);
    assert.equal(inlined.userJourneys[0].steps[1].screenshots[0].src, TINY_PNG_DATA_URI);
    assert.equal(inlined.userJourneys[0].video.src, TINY_MP4_DATA_URI);
    assert.match(render(ledger, inlined), /data:video\/mp4;base64/);

    // Path traversal outside the report directory is rejected
    const escapeReport = structuredClone(report);
    escapeReport.userJourneys[0].steps[1].screenshots[0].src = path.join(outside, "secret.png");
    await assert.rejects(() => inlineJourneyMedia(escapeReport, { baseDir: root }), /inside the report directory/i);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});
