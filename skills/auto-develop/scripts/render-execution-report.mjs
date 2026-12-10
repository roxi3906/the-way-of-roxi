import { readFileSync } from "node:fs";
import { mkdir, readFile, realpath, rename, unlink, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assertDecisionLedgerJson, readDecisionLedger } from "./decision-ledger.mjs";

const copy = {
  en: {
    parentTask: "Parent task", childTasks: "Related child tasks", workflowStatus: "Workflow status", tracking: "Project management", report: "Execution report", overview: "Task overview", stages: "Milestones", review: "Code review & fixes", decisions: "Decision tree",
    completed: "Completed", paused: "Paused", elapsed: "Elapsed time", started: "Started", ended: "Report cutoff", pr: "Pull request",
    running: "In progress", analysis: "Analysis", repository: "Repository", workdir: "Working directory", branch: "Task branch", prNumber: "PR number", reviewedAt: "Reviewed at", fixedAt: "Fixed at", verifiedAt: "Reverified at", live: "Live updates", liveError: "Update failed; showing last valid report", disconnected: "Disconnected; reconnecting",
    notRecorded: "Not recorded", notCreated: "Not created", pending: "Pending", none: "None recorded",
    context: "Delivery context", verification: "Verification", command: "Command", result: "Result", records: "Status & audit evidence",
    finding: "Finding", fix: "Fix", recheck: "Verification", fixed: "Fixed", unresolved: "Unresolved", deferred: "Deferred",
    goal: "User goal", details: "Decision details", ledger: "Decision ledger", recommended: "Recommended", option: "Option",
    node: "Node", created: "Created at", trigger: "Trigger", evidence: "Evidence", options: "Options", recommendation: "Recommendation",
    selection: "Selection", reason: "Reason", risk: "Risk", reversibility: "Reversibility", involvement: "User involvement", outcome: "Outcome",
    updated: "Updated at", emptyTree: "No decisions recorded", selected: "Selected", parent: "Parent decision", outline: "Decision outline",
    type: "Decision type", schema: "Schema version", sessionId: "Session ID", sessionName: "Session name", language: "Language", root: "Root decision", riskLevel: "Risk level", base: "Base branch", head: "Head branch", prState: "PR state",
    journeys: "User journeys", viewJourneys: "View user journeys", journeyOverview: "Source & verification overview",
    journeyExternal: "External", journeyInternal: "Internal",
    journeyExternalHint: "Provided design draft and implementation plan in session",
    journeyInternalHint: "Derived by auto-develop from brief requirement",
    journeyPassed: "E2E passed", journeyPending: "Pending E2E", journeyFailed: "E2E failed",
    journeySource: "Source", journeyEntry: "Entry flow", journeySpec: "E2E spec", journeyVerifiedAt: "Verified at",
    journeyChain: "Operational chain & E2E screenshots", journeyCollapsedHint: "collapsed by default",
    journeyExpandAll: "Expand all screenshots", journeyCollapseAll: "Collapse all screenshots",
    journeyViewShot: "View E2E screenshot", journeyHideShot: "Hide screenshot", journeyZoom: "Click to inspect",
    journeyVideo: "E2E walkthrough video", journeyVideoReason: "Recording reason", journeyFallback: "E2E evidence unavailable",
    journeyCopy: "Copy", journeyCopied: "Copied", journeyCopiedPrefix: "Copied:", journeyEmpty: "No user journeys recorded",
    journeyClose: "Close (Esc)", journeyPrev: "Previous", journeyNext: "Next",
    journeyStepsUnit: "steps", journeyShotsUnit: "screenshots", journeyVideosUnit: "videos", journeyItemsUnit: "journeys",
  },
  zh: {
    parentTask: "父任务", childTasks: "关联子任务", workflowStatus: "流转状态", tracking: "项目管理", report: "执行结果报告", overview: "任务概览", stages: "有价值的中间阶段", review: "代码审查与修复", decisions: "决策树",
    completed: "已完成", paused: "已暂停", elapsed: "总耗时", started: "开始时间", ended: "报告截止时间", pr: "Pull request",
    running: "进行中", analysis: "任务分析", repository: "仓库", workdir: "工作目录", branch: "任务分支", prNumber: "PR 编号", reviewedAt: "审查时间", fixedAt: "修复时间", verifiedAt: "复验时间", live: "实时更新", liveError: "更新失败，正在显示上一次有效报告", disconnected: "连接已断开，正在重连",
    notRecorded: "未记录", notCreated: "未创建", pending: "待确定", none: "无记录",
    context: "交付上下文", verification: "验证结果", command: "命令", result: "结果", records: "状态与审计证据",
    finding: "审查发现", fix: "对应修复", recheck: "修复验证", fixed: "已修复", unresolved: "未解决", deferred: "已延期",
    goal: "用户目标", details: "决策明细", ledger: "决策账本", recommended: "推荐", option: "选项",
    node: "节点", created: "创建时间", trigger: "触发原因", evidence: "证据", options: "选项", recommendation: "推荐方案",
    selection: "选择方案", reason: "决策理由", risk: "风险", reversibility: "可逆性", involvement: "用户参与", outcome: "最终结果",
    updated: "更新时间", emptyTree: "尚未记录决策", selected: "已选择", parent: "父决策", outline: "决策大纲",
    type: "决策类型", schema: "结构版本", sessionId: "会话 ID", sessionName: "会话名称", language: "语言", root: "根决策", riskLevel: "风险级别", base: "目标分支", head: "来源分支", prState: "PR 状态",
    journeys: "用户旅程", viewJourneys: "查看用户旅程", journeyOverview: "来源与验收概览",
    journeyExternal: "外部", journeyInternal: "内部",
    journeyExternalHint: "启动时会话提供设计稿与实施方案",
    journeyInternalHint: "简要需求由 auto-develop 整理",
    journeyPassed: "E2E 已通过", journeyPending: "待验证", journeyFailed: "E2E 失败",
    journeySource: "来源说明", journeyEntry: "入口链路", journeySpec: "E2E 用例", journeyVerifiedAt: "验证时间",
    journeyChain: "操作链路与 E2E 截图", journeyCollapsedHint: "默认收起",
    journeyExpandAll: "全部展开截图", journeyCollapseAll: "全部收起截图",
    journeyViewShot: "查看 E2E 截图", journeyHideShot: "收起截图", journeyZoom: "点击放大查验",
    journeyVideo: "E2E 操作视频", journeyVideoReason: "录制原因", journeyFallback: "E2E 证据待补齐",
    journeyCopy: "复制", journeyCopied: "已复制", journeyCopiedPrefix: "已复制：", journeyEmpty: "未记录用户旅程",
    journeyClose: "关闭查验（Esc）", journeyPrev: "上一张", journeyNext: "下一张",
    journeyStepsUnit: "步", journeyShotsUnit: "张截图", journeyVideosUnit: "段视频", journeyItemsUnit: "条旅程",
  },
};

const CORE_LABEL_KEYS = Object.keys(copy.en).filter(
  (key) => !["tracking", "parentTask", "childTasks", "workflowStatus"].includes(key) && !key.startsWith("journey") && key !== "journeys" && key !== "viewJourneys",
);
const JOURNEY_LABEL_KEYS = Object.keys(copy.en).filter((key) => key.startsWith("journey") || key === "journeys" || key === "viewJourneys");

const IMAGE_DATA_URI = /^data:image\/(?:png|jpeg|jpg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/i;
const VIDEO_DATA_URI = /^data:video\/(?:mp4|webm|ogg);base64,[A-Za-z0-9+/=]+$/i;
const LOCAL_MEDIA_MIME = {
  image: {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".svg": "image/svg+xml",
  },
  video: {
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".ogg": "video/ogg",
  },
};

const escape = (value) => String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const requireText = (value, name, allowEmpty = false) => {
  if (typeof value !== "string" || (!allowEmpty && !value.trim())) throw new Error(`Invalid report ${name}`);
};
const textArray = (value, name) => {
  if (!Array.isArray(value)) throw new Error(`Invalid report ${name}`);
  for (const item of value) requireText(item, name);
};
const entries = (value, name, fields) => {
  if (!Array.isArray(value)) throw new Error(`Invalid report ${name}`);
  for (const item of value) {
    if (!item || typeof item !== "object") throw new Error(`Invalid report ${name}`);
    for (const field of fields) requireText(item[field], `${name}.${field}`);
    if (name === "stages" || name === "reviews") textArray(item.evidence, `${name}.evidence`);
  }
};

export function formatJourneyCopyText({ chapterNumber = "02", chapterTitle, id, title }) {
  return `${chapterNumber} ${chapterTitle} / ${id} ${title}`;
}

// Validate image and video sources strictly so untrusted HTML or credentials cannot enter reports.
function validateMediaSrc(value, kind, name) {
  requireText(value, name);
  const pattern = kind === "video" ? VIDEO_DATA_URI : IMAGE_DATA_URI;
  if (pattern.test(value)) return "data";
  let url;
  try { url = new URL(value); } catch { throw new Error(`Invalid journey ${kind} source: ${name}`); }
  if (!/^https?:\/\//i.test(value) || !["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new Error(`Invalid journey ${kind} source: ${name}`);
  }
  return "http";
}

// Tracking metadata stays structured; arbitrary evidence text is never interpreted as links.
function validateTrackingItems(items) {
  if (items === undefined) return;
  entries(items, "trackingItems", ["platform", "title", "status"]);
  for (const item of items) {
    requireText(item.url, "trackingItems.url", true);
    if (item.reason !== undefined) requireText(item.reason, "trackingItems.reason");
    if (!item.url) {
      requireText(item.reason, "trackingItems.reason");
      continue;
    }
    let url;
    try { url = new URL(item.url); } catch { throw new Error("Invalid tracking URL"); }
    if (!/^https?:\/\//i.test(item.url) || !["http:", "https:"].includes(url.protocol) || url.username || url.password) {
      throw new Error("Invalid tracking URL");
    }
  }
}

function validateTime(value, name) {
  requireText(value, name, true);
  if (value && (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value) || !Number.isFinite(Date.parse(value)))) {
    throw new Error(`Invalid report time: ${name}`);
  }
  if (value) {
    const date = value.slice(0, 10);
    if (new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date || Number(value.slice(11, 13)) > 23) {
      throw new Error(`Invalid report calendar time: ${name}`);
    }
  }
}

// Inline local screenshot/video files within the report's private directory so snapshots stay offline.
export async function inlineJourneyMedia(report, { baseDir }) {
  if (!report || !Array.isArray(report.userJourneys) || !report.userJourneys.length) return report;
  if (typeof baseDir !== "string" || !path.isAbsolute(baseDir)) throw new Error("Absolute baseDir is required to inline journey media");
  const rootDir = await realpath(baseDir);
  const cloned = structuredClone(report);

  const resolveLocalToDataUri = async (src, kind, name) => {
    if (typeof src !== "string" || !src.trim()) return src;
    if (/^(?:data:|https?:\/\/)/i.test(src)) return src;
    const candidate = path.isAbsolute(src) ? src : path.resolve(rootDir, src);
    let resolved;
    try { resolved = await realpath(candidate); } catch { throw new Error(`Missing local journey ${kind} file: ${name}`); }
    const relative = path.relative(rootDir, resolved);
    if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
      throw new Error(`Local journey ${kind} file must stay inside the report directory: ${name}`);
    }
    const ext = path.extname(resolved).toLowerCase();
    const mime = LOCAL_MEDIA_MIME[kind][ext];
    if (!mime) throw new Error(`Unsupported local journey ${kind} format: ${name}`);
    const bytes = await readFile(resolved);
    return `data:${mime};base64,${bytes.toString("base64")}`;
  };

  for (const journey of cloned.userJourneys) {
    if (!journey || typeof journey !== "object") continue;
    if (Array.isArray(journey.steps)) {
      for (const step of journey.steps) {
        if (!step || !Array.isArray(step.screenshots)) continue;
        for (const shot of step.screenshots) {
          if (shot && typeof shot === "object") {
            shot.src = await resolveLocalToDataUri(shot.src, "image", "userJourneys.steps.screenshots.src");
          }
        }
      }
    }
    if (journey.video && typeof journey.video === "object") {
      journey.video.src = await resolveLocalToDataUri(journey.video.src, "video", "userJourneys.video.src");
      if (journey.video.poster) {
        journey.video.poster = await resolveLocalToDataUri(journey.video.poster, "image", "userJourneys.video.poster");
      }
    }
  }
  return cloned;
}

function validateUserJourneys(journeys, reportStatus) {
  if (!Array.isArray(journeys)) throw new Error("Invalid report userJourneys");
  const ids = new Set();
  const mediaFlags = { hasHttpImage: false, hasHttpVideo: false, hasVideo: false };
  for (const journey of journeys) {
    if (!journey || typeof journey !== "object") throw new Error("Invalid report userJourneys");
    for (const field of ["id", "title", "source", "sourceDetail", "status"]) {
      requireText(journey[field], `userJourneys.${field}`);
    }
    if (ids.has(journey.id)) throw new Error(`Duplicate user journey id: ${journey.id}`);
    ids.add(journey.id);
    if (!["external", "internal"].includes(journey.source)) throw new Error(`Invalid user journey source: ${journey.source}`);
    if (!["passed", "pending", "failed"].includes(journey.status)) throw new Error(`Invalid user journey status: ${journey.status}`);
    if (reportStatus === "completed" && journey.status === "failed") throw new Error("Completed report has failed user journeys");
    for (const field of ["entryPath", "specFile", "fallbackReason"]) {
      if (journey[field] !== undefined) requireText(journey[field], `userJourneys.${field}`, true);
    }
    if (journey.status !== "passed") requireText(journey.fallbackReason, "userJourneys.fallbackReason");
    validateTime(journey.verifiedAt ?? "", "userJourneys.verifiedAt");
    validateTrackingItems(journey.trackingItems);
    if (!Array.isArray(journey.steps) || !journey.steps.length) throw new Error("Invalid report userJourneys.steps");
    for (const step of journey.steps) {
      if (!step || typeof step !== "object") throw new Error("Invalid report userJourneys.steps");
      requireText(step.action, "userJourneys.steps.action");
      requireText(step.result, "userJourneys.steps.result");
      if (step.num !== undefined) requireText(step.num, "userJourneys.steps.num");
      if (step.screenshots !== undefined) {
        if (!Array.isArray(step.screenshots)) throw new Error("Invalid report userJourneys.steps.screenshots");
        for (const shot of step.screenshots) {
          if (!shot || typeof shot !== "object") throw new Error("Invalid report userJourneys.steps.screenshots");
          if (validateMediaSrc(shot.src, "image", "userJourneys.steps.screenshots.src") === "http") mediaFlags.hasHttpImage = true;
          requireText(shot.caption, "userJourneys.steps.screenshots.caption");
          for (const field of ["checkpoint", "viewport", "capturedAt"]) {
            if (shot[field] !== undefined) requireText(shot[field], `userJourneys.steps.screenshots.${field}`, true);
          }
          if (shot.capturedAt) validateTime(shot.capturedAt, "userJourneys.steps.screenshots.capturedAt");
        }
      }
    }
    if (journey.video !== undefined && journey.video !== null) {
      if (typeof journey.video !== "object") throw new Error("Invalid report userJourneys.video");
      mediaFlags.hasVideo = true;
      if (validateMediaSrc(journey.video.src, "video", "userJourneys.video.src") === "http") mediaFlags.hasHttpVideo = true;
      requireText(journey.video.reason, "userJourneys.video.reason");
      if (journey.video.title !== undefined) requireText(journey.video.title, "userJourneys.video.title", true);
      if (journey.video.poster !== undefined && journey.video.poster !== "") {
        if (validateMediaSrc(journey.video.poster, "image", "userJourneys.video.poster") === "http") mediaFlags.hasHttpImage = true;
      }
      validateTime(journey.video.capturedAt ?? "", "userJourneys.video.capturedAt");
    }
  }
  return mediaFlags;
}

function elapsedTime(report, labels) {
  for (const name of ["startedAt", "endedAt"]) validateTime(report[name], name);
  if (!report.startedAt || !report.endedAt) return labels.notRecorded;
  const seconds = Math.floor((Date.parse(report.endedAt) - Date.parse(report.startedAt)) / 1000);
  if (seconds < 0) throw new Error("Report end time precedes start time");
  return `${Math.floor(seconds / 3600) ? `${Math.floor(seconds / 3600)}h ` : ""}${Math.floor(seconds % 3600 / 60)}m ${seconds % 60}s`;
}

export function renderExecutionReport(document, report, { live = false } = {}) {
  const ledger = assertDecisionLedgerJson(document);
  const language = ledger.session.language || "en";
  const baseCopy = language.startsWith("zh") ? copy.zh : language.startsWith("en") ? copy.en : undefined;
  const labels = { ...baseCopy, ...report.labels };
  // Older translated reports can keep their existing tracking/outcome label overrides.
  labels.parentTask ??= labels.tracking;
  labels.childTasks ??= labels.tracking;
  labels.workflowStatus ??= labels.outcome;
  for (const key of CORE_LABEL_KEYS) requireText(labels[key], `labels.${key}`);
  const hasJourneys = report.userJourneys !== undefined;
  if (hasJourneys) {
    for (const key of JOURNEY_LABEL_KEYS) {
      labels[key] ??= copy.en[key];
      requireText(labels[key], `labels.${key}`);
    }
  }
  if (!["completed", "paused", "running"].includes(report.status)) throw new Error("Invalid report status");
  requireText(report.summary, "summary");
  requireText(report.reviewSummary, "reviewSummary");
  if (report.notice !== undefined) requireText(report.notice, "notice");
  for (const field of ["analysis", "repository", "workdir", "branch"]) {
    if (report[field] !== undefined) requireText(report[field], field, true);
  }
  if (report.workdir && !path.isAbsolute(report.workdir)) throw new Error("Invalid report workdir: absolute path required");
  validateTime(report.reviewedAt ?? "", "reviewedAt");
  entries(report.context, "context", ["label", "value"]);
  entries(report.stages, "stages", ["title", "summary"]);
  entries(report.reviews, "reviews", ["severity", "finding", "fix", "verification", "status"]);
  entries(report.verification, "verification", ["command", "result"]);
  textArray(report.records, "records");
  const journeyMedia = hasJourneys ? validateUserJourneys(report.userJourneys, report.status) : null;
  // Presentation-only bindings attach work items to immutable ledger IDs without migrating the ledger.
  const decisionTracking = new Map();
  if (report.decisionTracking !== undefined) {
    entries(report.decisionTracking, "decisionTracking", ["decisionId"]);
    const decisionIds = new Set(ledger.decisions.map((decision) => decision.id));
    for (const binding of report.decisionTracking) {
      if (!decisionIds.has(binding.decisionId) || decisionTracking.has(binding.decisionId)) {
        throw new Error("Invalid decision tracking identity: unknown or duplicate decision");
      }
      if (!Array.isArray(binding.trackingItems)) throw new Error("Invalid decision tracking items");
      decisionTracking.set(binding.decisionId, binding.trackingItems);
    }
  }
  for (const owner of [report, ...report.stages, ...report.reviews, ...(report.decisionTracking || []), ...(hasJourneys ? report.userJourneys : [])]) {
    validateTrackingItems(owner.trackingItems);
    if (owner.trackingItems?.length) {
      requireText(owner === report ? labels.parentTask : labels.childTasks, "labels.tracking role");
      requireText(labels.workflowStatus, "labels.workflowStatus");
    }
  }
  const duration = elapsedTime(report, labels);
  const seen = new Set();
  for (const decision of ledger.decisions) {
    if (decision.parentId && !seen.has(decision.parentId)) throw new Error("Decision parent must precede its child");
    seen.add(decision.id);
    const required = [decision.selection, decision.outcome.status, decision.outcome.updatedAt, decision.title, decision.trigger, decision.reason, decision.risk.level, decision.risk.description, decision.reversibility, decision.userInvolvement, ...decision.evidence, ...decision.outcome.evidence];
    if (report.status === "completed" && (!decision.evidence.length || !decision.outcome.evidence.length || required.some((value) => !value.trim()))) {
      throw new Error(`Cannot complete report with incomplete decision ${decision.id}`);
    }
  }
  for (const review of report.reviews) {
    let previousTime = -Infinity;
    for (const field of ["reviewedAt", "fixedAt", "verifiedAt"]) {
      const value = review[field] ?? "";
      validateTime(value, `review.${field}`);
      if (value) {
        if (Date.parse(value) < previousTime) throw new Error("Review event time is out of order");
        previousTime = Date.parse(value);
      }
    }
    if (!["fixed", "unresolved", "deferred"].includes(review.status)) throw new Error("Invalid review status");
    if (report.status === "completed" && review.status !== "fixed") throw new Error("Completed report has unresolved review findings");
  }
  if (report.pr) {
    if (report.pr.number !== undefined && (!Number.isSafeInteger(report.pr.number) || report.pr.number < 1)) throw new Error("Invalid PR number");
    for (const field of ["url", "state", "base", "head"]) requireText(report.pr[field], `pr.${field}`);
    let url;
    try { url = new URL(report.pr.url); } catch { throw new Error("Invalid PR URL"); }
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("Invalid PR URL");
  }
  if (report.status === "completed" && (!report.pr || report.pr.state !== "draft" || report.pr.base === report.pr.head || !ledger.decisions.length)) {
    throw new Error("Completed report requires decisions and a draft PR with distinct refs");
  }

  const text = (value) => escape(value || labels.pending);
  const list = (items) => items.length ? `<ul>${items.map((item) => `<li>${escape(item)}</li>`).join("")}</ul>` : `<p class="muted">${escape(labels.none)}</p>`;
  const tracking = (items = [], parent = false) => {
    if (!items.length) return "";
    const itemLink = (item, value) => item.url
      ? `<a href="${escape(item.url)}" target="_blank" rel="noopener noreferrer">${escape(value)}</a>`
      : `<span>${escape(value)}</span>`;
    return `<div class="tracking-items${parent ? " parent-tracking" : ""}"><h4>${escape(parent ? labels.parentTask : labels.childTasks)}</h4><ul>${items.map((item) => `<li><span class="tracking-identity"><span class="muted">${escape(item.platform)}</span>${itemLink(item, item.title)}</span><span class="tracking-state"><span class="muted">${escape(labels.workflowStatus)}</span>${itemLink(item, item.status)}</span>${item.reason ? `<span class="tracking-reason muted">${escape(item.reason)}</span>` : ""}</li>`).join("")}</ul></div>`;
  };
  const badge = (value, label = labels[value]) => `<span class="badge ${value}">${escape(label)}</span>`;
  const detail = (label, html) => `<div><dt>${escape(label)}</dt><dd>${html}</dd></div>`;
  const definition = (label, value) => detail(label, text(value));
  const options = (decision) => decision.options.length ? `<ol class="decision-options">${decision.options.map((option, index) => `<li class="decision-option${option.recommended ? " recommended" : ""}" data-option-id="${escape(option.id)}"><div class="option-heading"><span class="option-number">${index + 1}</span><strong>${escape(option.label)}</strong><code>${escape(option.id)}</code><span class="option-markers">${option.recommended ? badge("recommended") : ""}${decision.selection === option.id ? badge("chosen", labels.selected) : ""}</span></div><p>${escape(option.description)}</p>${decision.selection === option.id ? `<div class="selection-explanation"><h4>${escape(labels.reason)}</h4><p>${text(decision.reason)}</p></div>` : ""}</li>`).join("")}</ol>` : `<p>${text("")}</p>`;
  const optionRef = (decision, id) => {
    const index = decision.options.findIndex((option) => option.id === id);
    return index < 0 ? text("") : `<span>${escape(decision.options[index].label)}</span> <code>${escape(id)}</code>`;
  };
  const timestamp = (label, value) => `<span class="timestamp"><span>${escape(label)}</span>${value ? `<time datetime="${escape(value)}">${escape(value)}</time>` : `<span>${escape(labels.notRecorded)}</span>`}</span>`;

  // Render optional Chapter 02 User Journeys with source tags, collapsible E2E screenshots, copy button, and conditional video.
  let overviewJourneysHtml = "";
  let journeysChapterHtml = "";
  let journeysSuffixHtml = "";
  if (hasJourneys) {
    const journeys = report.userJourneys;
    const externalCount = journeys.filter((j) => j.source === "external").length;
    const internalCount = journeys.filter((j) => j.source === "internal").length;
    const passedCount = journeys.filter((j) => j.status === "passed").length;
    const totalShots = journeys.reduce((sum, j) => sum + j.steps.reduce((s, step) => s + (step.screenshots?.length || 0), 0), 0);
    const totalVideos = journeys.filter((j) => Boolean(j.video)).length;
    const sourceBadge = (source) => `<span class="badge ${source === "external" ? "source-external" : "source-internal"}">${escape(source === "external" ? labels.journeyExternal : labels.journeyInternal)}</span>`;
    const statusBadge = (status) => {
      const cls = status === "passed" ? "completed" : status === "failed" ? "unresolved" : "paused";
      const label = status === "passed" ? labels.journeyPassed : status === "failed" ? labels.journeyFailed : labels.journeyPending;
      return `<span class="badge ${cls}">${escape(label)}</span>`;
    };
    const sourceCounts = [
      externalCount ? `${sourceBadge("external")}<span>${externalCount}</span>` : "",
      internalCount ? `${sourceBadge("internal")}<span>${internalCount}</span>` : "",
    ].filter(Boolean).join("");

    overviewJourneysHtml = `<div class="overview-journeys"><span class="overview-journeys-label">${escape(labels.journeys)}</span><span class="overview-journeys-stat">${journeys.length} ${escape(labels.journeyItemsUnit)} · ${escape(labels.journeyPassed)} ${passedCount}/${journeys.length}</span>${sourceCounts ? `<span class="journey-summary-legend-item">${sourceCounts}</span>` : ""}<span class="muted">${totalShots} ${escape(labels.journeyShotsUnit)}${totalVideos ? ` · ${totalVideos} ${escape(labels.journeyVideosUnit)}` : ""}</span><a class="overview-journeys-link" href="#journeys">${escape(labels.viewJourneys)}</a></div>`;

    const journeyItemsHtml = journeys.map((journey, jIndex) => {
      const sourceLabel = journey.source === "external" ? labels.journeyExternal : labels.journeyInternal;
      const copyText = formatJourneyCopyText({ chapterNumber: "02", chapterTitle: labels.journeys, id: journey.id, title: journey.title });
      const copyBtn = `<button type="button" class="journey-copy-btn" data-copy-journey="${escape(copyText)}" data-copy-label="${escape(labels.journeyCopy)}" data-copied-label="${escape(labels.journeyCopied)}" aria-label="${escape(`${labels.journeyCopy}: ${copyText}`)}" title="${escape(copyText)}"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.5V3.5A1.5 1.5 0 0 0 9 2H3.5A1.5 1.5 0 0 0 2 3.5V9a1.5 1.5 0 0 0 1.5 1.5h2"/></svg><span data-copy-label>${escape(labels.journeyCopy)}</span></button>`;
      const journeyShots = journey.steps.reduce((sum, step) => sum + (step.screenshots?.length || 0), 0);

      const stepsListHtml = journey.steps.map((step, sIndex) => {
        const stepNum = step.num || String(sIndex + 1).padStart(2, "0");
        const shots = step.screenshots || [];
        if (!shots.length) {
          return `<li class="journey-step" data-step-num="${escape(stepNum)}"><div class="journey-step-card"><div class="journey-step-row"><div class="journey-step-copy"><div class="journey-step-action">${escape(step.action)}</div><div class="journey-step-result">${escape(step.result)}</div></div></div></div></li>`;
        }
        const panelId = `journey-${jIndex + 1}-step-${sIndex + 1}-panel`;
        const collapsedLabel = `${labels.journeyViewShot} (${shots.length})`;
        const cardsHtml = shots.map((shot) => {
          const metaParts = [shot.checkpoint, shot.viewport, shot.capturedAt].filter(Boolean);
          const metaText = metaParts.join(" · ");
          return `<figure class="media-card"><button type="button" class="media-card-trigger" data-lightbox-src="${escape(shot.src)}" data-lightbox-journey="${escape(journey.id)}" data-lightbox-title="${escape(journey.title)}" data-lightbox-source="${escape(journey.source)}" data-lightbox-source-label="${escape(sourceLabel)}" data-lightbox-caption="${escape(shot.caption)}" data-lightbox-meta="${escape(metaText)}"><img src="${escape(shot.src)}" alt="${escape(shot.caption)}"><span class="media-card-zoom">${escape(labels.journeyZoom)}</span></button><figcaption><span class="media-card-title">${escape(shot.caption)}</span>${metaText ? `<span class="media-card-meta">${escape(metaText)}</span>` : ""}</figcaption></figure>`;
        }).join("");
        return `<li class="journey-step" data-step-num="${escape(stepNum)}"><div class="journey-step-card"><button type="button" class="journey-step-row" data-step-toggle aria-expanded="false" aria-controls="${escape(panelId)}" data-collapsed-label="${escape(collapsedLabel)}" data-expanded-label="${escape(labels.journeyHideShot)}"><div class="journey-step-copy"><div class="journey-step-action">${escape(step.action)}</div><div class="journey-step-result">${escape(step.result)}</div></div><span class="journey-step-toggle-pill"><span data-step-toggle-label>${escape(collapsedLabel)}</span><span class="journey-step-chevron" aria-hidden="true">▸</span></span></button><div class="journey-step-panel" id="${escape(panelId)}" hidden><div class="journey-screenshots">${cardsHtml}</div></div></div></li>`;
      }).join("");

      const chainHtml = `<div class="journey-chain"><div class="journey-chain-head"><h4 class="journey-subhead">${escape(labels.journeyChain)} (${journey.steps.length} ${escape(labels.journeyStepsUnit)}${journeyShots ? ` · ${journeyShots} ${escape(labels.journeyShotsUnit)} · ${escape(labels.journeyCollapsedHint)}` : ""})</h4>${journeyShots ? `<div class="journey-chain-head-actions"><button type="button" class="journey-chain-all-btn" data-chain-toggle-all="expand" data-expand-label="${escape(labels.journeyExpandAll)}" data-collapse-label="${escape(labels.journeyCollapseAll)}">${escape(labels.journeyExpandAll)}</button></div>` : ""}</div><ol class="journey-steps">${stepsListHtml}</ol></div>`;

      const videoHtml = journey.video
        ? `<div class="journey-media"><figure class="journey-video"><div class="journey-video-head"><h4 class="journey-subhead">${escape(journey.video.title || labels.journeyVideo)}</h4><span class="journey-video-reason"><strong>${escape(labels.journeyVideoReason)}: </strong>${escape(journey.video.reason)}</span></div><video controls preload="metadata"${journey.video.poster ? ` poster="${escape(journey.video.poster)}"` : ""}><source src="${escape(journey.video.src)}"></video>${journey.video.capturedAt ? `<figcaption class="media-card-meta">${escape(journey.video.capturedAt)}</figcaption>` : ""}</figure></div>`
        : "";

      const fallbackHtml = journey.fallbackReason
        ? `<div class="journey-fallback${journey.status === "failed" ? " is-failed" : ""}"><strong>${escape(labels.journeyFallback)}</strong><p>${escape(journey.fallbackReason)}</p></div>`
        : "";

      const metaRows = [
        journey.entryPath ? detail(labels.journeyEntry, `<code>${escape(journey.entryPath)}</code>`) : "",
        journey.specFile ? detail(labels.journeySpec, `<code>${escape(journey.specFile)}</code>`) : "",
        detail(labels.journeyVerifiedAt, escape(journey.verifiedAt || labels.notRecorded)),
      ].filter(Boolean).join("");

      return `<li class="journey-item" id="journey-${jIndex + 1}" data-journey-id="${escape(journey.id)}" data-journey-source="${escape(journey.source)}"><header class="block-heading journey-heading"><code class="journey-id">${escape(journey.id)}</code><h3>${escape(journey.title)}</h3>${copyBtn}${sourceBadge(journey.source)}${statusBadge(journey.status)}</header>${tracking(journey.trackingItems)}<div class="journey-provenance${journey.source === "internal" ? " is-internal" : ""}"><strong>${escape(`${labels.journeySource} (${sourceLabel}):`)}</strong>${escape(journey.sourceDetail)}</div><dl class="compact-facts journey-meta">${metaRows}</dl>${chainHtml}${videoHtml}${fallbackHtml}</li>`;
    }).join("");

    const summaryStrip = `<div class="journey-summary-strip"><div class="journey-summary-facts"><strong>${escape(labels.journeyOverview)}</strong><span class="journey-summary-legend-item">${sourceBadge("external")}<span>${escape(labels.journeyExternalHint)} (${externalCount})</span></span><span class="journey-summary-legend-item">${sourceBadge("internal")}<span>${escape(labels.journeyInternalHint)} (${internalCount})</span></span><span class="muted">${totalShots} ${escape(labels.journeyShotsUnit)} · ${totalVideos} ${escape(labels.journeyVideosUnit)}</span></div></div>`;

    journeysChapterHtml = `<section id="journeys"><h2 class="chapter-heading"><span class="section-number">02</span>${escape(labels.journeys)}</h2>${summaryStrip}${journeys.length ? `<ol class="journey-list">${journeyItemsHtml}</ol>` : `<p class="muted">${escape(labels.journeyEmpty)}</p>`}</section>`;

    journeysSuffixHtml = `${totalShots ? `<div class="journey-lightbox" id="journey-lightbox" role="dialog" aria-modal="true" aria-labelledby="lightbox-heading" hidden><div class="journey-lightbox-dialog"><div class="journey-lightbox-head"><div class="journey-lightbox-title"><code class="journey-id" id="lightbox-journey-id"></code><span class="badge" id="lightbox-source-badge"></span><h3 id="lightbox-heading"></h3></div><button type="button" class="journey-lightbox-btn" id="lightbox-close">${escape(labels.journeyClose)}</button></div><div class="journey-lightbox-body"><img id="lightbox-image" src="" alt=""></div><div class="journey-lightbox-foot"><div><strong id="lightbox-caption"></strong> <span id="lightbox-meta"></span></div><div class="journey-lightbox-nav"><button type="button" class="journey-lightbox-btn" id="lightbox-prev">${escape(labels.journeyPrev)}</button><button type="button" class="journey-lightbox-btn" id="lightbox-next">${escape(labels.journeyNext)}</button></div></div></div></div>` : ""}<div class="journey-copy-toast" id="journey-copy-toast" data-prefix="${escape(labels.journeyCopiedPrefix)}" role="status" aria-live="polite" hidden></div>`;
  }

  const depths = new Map();
  const outline = `<nav class="decision-outline" aria-label="${escape(labels.outline)}"><h3>${escape(labels.outline)}</h3><ol>${ledger.decisions.map((decision, index) => {
    const depth = decision.parentId ? depths.get(decision.parentId) + 1 : 0;
    depths.set(decision.id, depth);
    const accessibleName = `${decision.id} ${decision.title || labels.pending}, ${decision.parentId ? `${labels.parent} ${decision.parentId}` : labels.root}`;
    return `<li style="--depth:${Math.min(depth, 3)}"><a href="#decision-${index + 1}" aria-label="${escape(accessibleName)}"><code>${escape(decision.id)}</code><span>${text(decision.title)}</span></a></li>`;
  }).join("")}</ol></nav>`;
  const timeline = ledger.decisions.map((decision, index) => `<li class="decision" id="decision-${index + 1}" data-decision-id="${escape(decision.id)}" data-parent-id="${escape(decision.parentId)}">
<header class="decision-heading block-heading"><div class="decision-times">${timestamp(labels.created, decision.createdAt)}${timestamp(labels.updated, decision.outcome.updatedAt)}</div><div class="decision-title"><code class="decision-id">${escape(decision.id)}</code><h3>${text(decision.title)}</h3></div></header>
${tracking(decisionTracking.get(decision.id))}
<dl class="decision-facts">${definition(labels.type, decision.type)}${definition(labels.parent, decision.parentId || labels.root)}${definition(labels.trigger, decision.trigger)}${detail(labels.evidence, list(decision.evidence))}</dl>
<div class="options"><h4>${escape(labels.options)}</h4>${options(decision)}</div>
<dl class="decision-facts">${detail(labels.recommendation, optionRef(decision, decision.recommendation))}${detail(labels.selection, optionRef(decision, decision.selection))}${decision.selection ? "" : definition(labels.reason, decision.reason)}${definition(labels.riskLevel, decision.risk.level)}${definition(labels.risk, decision.risk.description)}${definition(labels.reversibility, decision.reversibility)}${definition(labels.involvement, decision.userInvolvement)}</dl>
<div class="decision-outcome"><h4>${escape(labels.outcome)}</h4><p>${text(decision.outcome.status)}</p>${list(decision.outcome.evidence)}</div>
</li>`).join("");
  const stagesNumber = hasJourneys ? "03" : "02";
  const reviewNumber = hasJourneys ? "04" : "03";
  const decisionsNumber = hasJourneys ? "05" : "04";
  const style = readFileSync(new URL("../assets/execution-report.css", import.meta.url), "utf8");
  const script = readFileSync(new URL("../assets/sticky-headings.js", import.meta.url), "utf8") + (live ? readFileSync(new URL("../assets/live-report.js", import.meta.url), "utf8") : "");
  const scriptHash = createHash("sha256").update(script).digest("base64");
  const mediaCsp = hasJourneys
    ? `img-src data:${journeyMedia.hasHttpImage ? " https: http:" : ""}; ${journeyMedia.hasVideo ? `media-src data:${journeyMedia.hasHttpVideo ? " https: http:" : ""}; ` : ""}`
    : "";
  return `<!doctype html>
<html lang="${escape(language)}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${scriptHash}'; ${mediaCsp}${live ? "connect-src 'self'; " : ""}base-uri 'none'; form-action 'none'">
<title>${escape(ledger.task.summary)} ${escape(labels.report)}</title><style>${style}</style></head>
<body><div class="page">
<header class="masthead"><span>AUTO DEVELOP</span><span class="muted">${escape(labels.report)}</span></header>
${live ? `<p class="live-status" role="status" data-ready="${escape(labels.live)}" data-error="${escape(labels.liveError)}" data-disconnected="${escape(labels.disconnected)}">${escape(labels.live)}</p>` : ""}
${report.notice ? `<aside class="notice">${escape(report.notice)}</aside>` : ""}
<main>
<section id="overview"><h2 class="chapter-heading"><span class="section-number">01</span>${escape(labels.overview)}</h2><div class="task-title"><h1>${escape(ledger.task.summary)}</h1>${badge(report.status)}</div><p class="lead">${escape(report.summary)}</p>
${tracking(report.trackingItems, true)}
${report.analysis ? `<div class="task-analysis"><h4>${escape(labels.analysis)}</h4><p>${escape(report.analysis)}</p></div>` : ""}
<dl class="overview-context">${definition(labels.repository, report.repository || labels.notRecorded)}${definition(labels.branch, report.branch || report.pr?.head || labels.notRecorded)}${definition(labels.workdir, report.workdir || labels.notRecorded)}</dl>
<div class="summary-facts"><dl class="summary-duration">${definition(labels.elapsed, duration)}</dl><dl>${definition(labels.started, report.startedAt || labels.notRecorded)}${definition(labels.ended, report.endedAt || labels.notRecorded)}</dl><dl>${definition(labels.prNumber, report.pr?.number ? `#${report.pr.number}` : report.pr ? labels.notRecorded : labels.notCreated)}${definition(labels.pr, report.pr?.url || labels.notCreated)}${report.pr ? definition(labels.prState, report.pr.state) : ""}</dl>${report.pr ? `<dl>${definition(labels.base, report.pr.base)}</dl>` : ""}</div>
${overviewJourneysHtml}
<div class="context"><h3 class="block-heading">${escape(labels.context)}</h3><dl class="compact-facts">${report.context.map((item) => definition(item.label, item.value)).join("")}</dl></div>
</section>
${journeysChapterHtml}
<section id="stages"><h2 class="chapter-heading"><span class="section-number">${stagesNumber}</span>${escape(labels.stages)}</h2>
${report.stages.length ? `<ol class="milestones">${report.stages.map((stage, index) => `<li><h3 class="block-heading"><span class="step">${String(index + 1).padStart(2, "0")}</span>${escape(stage.title)}</h3>${tracking(stage.trackingItems)}<p>${escape(stage.summary)}</p>${list(stage.evidence)}</li>`).join("")}</ol>` : `<p class="muted">${escape(labels.none)}</p>`}
<div class="verification"><h3 class="block-heading">${escape(labels.verification)}</h3>${report.verification.length ? `<div class="checks">${report.verification.map((check) => `<div><span class="muted">${escape(labels.command)}</span><code>${escape(check.command)}</code><span class="muted">${escape(labels.result)}</span><p>${escape(check.result)}</p></div>`).join("")}</div>` : `<p>${escape(labels.none)}</p>`}</div>
</section>
<section id="review"><h2 class="chapter-heading"><span class="section-number">${reviewNumber}</span>${escape(labels.review)}</h2><div class="review-times">${timestamp(labels.reviewedAt, report.reviewedAt)}</div><p>${escape(report.reviewSummary)}</p>
${report.reviews.map((review) => `<article class="review-item"><header class="block-heading review-heading"><div class="review-times">${timestamp(labels.reviewedAt, review.reviewedAt)}${timestamp(labels.fixedAt, review.fixedAt)}${timestamp(labels.verifiedAt, review.verifiedAt)}</div><div class="review-title"><span class="severity">${escape(review.severity)}</span><h3>${escape(review.finding)}</h3>${badge(review.status)}</div></header>${tracking(review.trackingItems)}<div class="repair"><div><h4>${escape(labels.fix)}</h4><p>${escape(review.fix)}</p></div><div><h4>${escape(labels.recheck)}</h4><p>${escape(review.verification)}</p></div></div>${list(review.evidence)}</article>`).join("")}
</section>
<section id="decisions"><h2 class="chapter-heading"><span class="section-number">${decisionsNumber}</span>${escape(labels.decisions)}</h2>
${timeline ? `<div class="decision-layout">${outline}<ol class="decision-timeline">${timeline}</ol></div>` : `<p>${escape(labels.emptyTree)}</p>`}
<div class="audit"><h3 class="block-heading">${escape(labels.records)}</h3><dl class="compact-facts">${definition(labels.schema, String(ledger.schemaVersion))}${definition(labels.sessionId, ledger.session.id)}${definition(labels.sessionName, ledger.session.name)}${definition(labels.language, ledger.session.language)}${definition(labels.ledger, ledger.task.ledgerPath)}</dl><pre>${escape(report.records.join("\n") || labels.none)}</pre></div>
</section>
</main><footer>AUTO DEVELOP</footer></div>${journeysSuffixHtml}<script>${script}</script></body></html>\n`;
}

async function main() {
  const args = process.argv.slice(2);
  const flags = new Map();
  for (let index = 0; index < args.length; index += 2) {
    if (!["--ledger", "--report", "--output"].includes(args[index]) || !args[index + 1] || flags.has(args[index])) throw new Error("Usage: --ledger <absolute.json> --report <absolute.json> --output <absolute.html>");
    flags.set(args[index], args[index + 1]);
  }
  if (flags.size !== 3 || [...flags.values()].some((value) => !path.isAbsolute(value))) throw new Error("All three absolute paths are required");
  const ledgerPath = path.resolve(flags.get("--ledger"));
  const reportPath = path.resolve(flags.get("--report"));
  const output = path.resolve(flags.get("--output"));
  if (!output.endsWith(".html") || [ledgerPath, reportPath].includes(output)) throw new Error("Output must be a separate .html file");
  const ledger = await readDecisionLedger(ledgerPath);
  const rawReport = JSON.parse(await readFile(reportPath, "utf8"));
  const report = await inlineJourneyMedia(rawReport, { baseDir: path.dirname(reportPath) });
  const html = renderExecutionReport(ledger, report);
  await mkdir(path.dirname(output), { recursive: true });
  const temporary = `${output}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, html, { encoding: "utf8", flag: "wx" });
    await rename(temporary, output);
  } finally {
    await unlink(temporary).catch(() => {});
  }
  if (await readFile(output, "utf8") !== html) throw new Error("HTML report read-back mismatch");
  process.stdout.write(`${JSON.stringify({ reportPath: output, decisionCount: ledger.decisions.length, status: report.status })}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
}
