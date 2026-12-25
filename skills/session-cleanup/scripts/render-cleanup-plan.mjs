import { readFileSync } from "node:fs";
import { mkdir, readFile, realpath, rename, unlink, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const VALID_ACTIONS = ["archive", "archive_session", "delete", "keep", "transition"];
export const VALID_RISKS = ["LOW", "MEDIUM", "HIGH"];

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const assetsDir = path.resolve(scriptDir, "..", "assets");
const bundledCss = readFileSync(path.join(assetsDir, "cleanup-approval.css"), "utf8");
const bundledJs = readFileSync(path.join(assetsDir, "cleanup-approval.js"), "utf8");

// Strip EventSource block from offline snapshots so saved HTML has zero network references.
const offlineJs = bundledJs.replace(
  /\n\s*const connectLiveUpdates = \(\) => \{[\s\S]*?\n\s*\};\n\n\s*bindRowEvents\(\);\n\s*bindToolbarEvents\(\);\n\s*syncState\(\);\n\s*connectLiveUpdates\(\);/,
  "\n\n  bindRowEvents();\n  bindToolbarEvents();\n  syncState();",
);

export const copy = {
  zh: {
    brand: "Session Cleanup · 会话清理审批",
    pageTitle: "会话清理审批",
    revPrefix: "方案 v",
    liveConnected: "实时同步已连接",
    liveDisconnected: "连接已断开，正在重连",
    liveError: "刷新异常，当前显示上一有效版本",
    offlineSnapshot: "离线快照（只读）",
    prMerged: "已合并",
    repository: "仓库",
    branchFlow: "分支",
    archiveDir: "私有归档目录",
    generatedAt: "整理时间",
    revisionNotes: "修订说明",
    statArchive: "归档至私有目录",
    statArchiveSession: "工具归档会话",
    statDelete: "直接删除",
    statKeep: "保留现状",
    statTransition: "流转工作项",
    statManualSessions: "需手动归档会话",
    statBlocked: "安全阻断",
    filterModified: "仅看已调整",
    expandAll: "展开全部命令",
    collapseAll: "收起全部命令",
    itemsUnit: "项",
    confirmHint: "再次点击确认改为「{action}」",
    movedToast: "已移出原分组并移至「{group}」",
    jumpToMoved: "定位查看",
    actionUnavailable: "此资源类型不支持该清理方式",
    defaultPrefix: "默认：",
    modifiedTag: "已调整",
    blockedTag: "BLOCKED",
    machinePrefix: "机器：",
    sessionNamePrefix: "会话：",
    sessionToolPrefix: "工具：",
    copy: "复制",
    copied: "已复制",
    addNote: "添加意见",
    editNote: "编辑意见",
    notePlaceholder: "输入针对此项的调整说明或保留理由...",
    detailsSummary: "查看归属证据、精确命令与恢复方式",
    evidenceLabel: "归属证据",
    sessionNameLabel: "会话名称",
    sessionToolLabel: "会话工具",
    targetLabel: "归档目标",
    commandLabel: "精确命令",
    recoveryLabel: "恢复方式",
    globalCommentLabel: "全局审批意见（可选）",
    globalCommentPlaceholder: "如有整体策略调整、特殊保留要求或补充说明，可直接在此输入；填写后按钮将变为“调整方案”发回 Agent 处理。",
    emptyFilter: "当前没有已调整或带意见的清理项。",
    cleanSummary: "方案未修改，确认后将按上述精确命令执行",
    dirtySummary: "已修改 {actions} 项方案 · {comments} 条意见",
    resetDefaults: "重置为默认",
    approveBtn: "批准并执行清理",
    reviseBtn: "调整方案",
    submitting: "正在提交...",
    sentApprove: "已批准，Agent 正在二次复核并执行清理。",
    sentRevise: "调整意见已发送给 Agent，正在重新整理方案，页面将在修订完成后自动刷新。",
    savedOfflineTitle: "审批意见已保存至本地文件，当前未检测到在线监听的 Agent；请复制下方回执发给 Agent 继续处理：",
    copyReceipt: "复制回执",
    submitFailed: "提交失败：",
    stalePlan: "方案已更新，正在刷新至最新版本...",
    offlineMode: "当前为离线只读快照，请通过本地审批服务链接提交审批。",
    offlineNotice: "此文件为自包含离线审批快照，用于审计留存；交互审批请通过本地审批服务链接打开。",
    actions: {
      archive: "归档至私有目录",
      archive_session: "通过工具归档会话",
      delete: "直接删除",
      keep: "保留现状",
      transition: "流转至终态",
    },
    actionGroups: {
      archive: {
        title: "转移到主仓库私有目录归档",
        description: "不可重现资产与会话记录（创意、架构、思路、实施方案等），无覆盖转移至主仓库私有归档目录。",
      },
      archive_session: {
        title: "通过工具归档会话",
        description: "调用对应宿主工具的原生会话管理能力（如 T3 线程归档、Antigravity 会话归档等）直接归档会话。",
      },
      delete: {
        title: "直接删除",
        description: "可重现测试/验收产物、截图、临时服务，以及通过安全门禁的分支与 Worktree。",
      },
      transition: {
        title: "流转项目管理工作项",
        description: "已确认绑定且满足验收条件的工作项，按当前工作流元数据流转至合法成功终态。",
      },
      keep: {
        title: "保留现状",
        description: "默认不作自动变更的项目，含跨机器委派人工选择项、受保护项或触发安全门禁的阻断项。",
      },
      manual_sessions: {
        title: "不支持工具归档的会话（需手动处理）",
        description: "以下会话所属工具暂未提供原生会话归档能力，无法自动归档；请结合会话名称与链接在对应工具中手动归档或关闭。",
      },
    },
    risks: {
      LOW: "LOW",
      MEDIUM: "MEDIUM",
      HIGH: "HIGH",
    },
  },
  en: {
    brand: "Session Cleanup · Approval",
    pageTitle: "Session Cleanup Approval",
    revPrefix: "Plan v",
    liveConnected: "Live sync active",
    liveDisconnected: "Disconnected; reconnecting",
    liveError: "Refresh error; showing last valid plan",
    offlineSnapshot: "Offline snapshot (read-only)",
    prMerged: "Merged",
    repository: "Repository",
    branchFlow: "Branch",
    archiveDir: "Private archive",
    generatedAt: "Prepared at",
    revisionNotes: "Revision notes",
    statArchive: "Archive to private dir",
    statArchiveSession: "Archive via tool",
    statDelete: "Delete directly",
    statKeep: "Keep as is",
    statTransition: "Transition item",
    statManualSessions: "Manual session archive",
    statBlocked: "Blocked",
    filterModified: "Modified only",
    expandAll: "Expand all commands",
    collapseAll: "Collapse all commands",
    itemsUnit: "items",
    confirmHint: "Click again to switch to \"{action}\"",
    movedToast: "Moved out of current group to \"{group}\"",
    jumpToMoved: "Locate",
    actionUnavailable: "Not available for this resource type",
    defaultPrefix: "Default: ",
    modifiedTag: "Adjusted",
    blockedTag: "BLOCKED",
    machinePrefix: "Host: ",
    sessionNamePrefix: "Session: ",
    sessionToolPrefix: "Tool: ",
    copy: "Copy",
    copied: "Copied",
    addNote: "Add note",
    editNote: "Edit note",
    notePlaceholder: "Enter adjustment notes or reasons to keep/change this item...",
    detailsSummary: "Inspect ownership evidence, exact command, and recovery",
    evidenceLabel: "Evidence",
    sessionNameLabel: "Session name",
    sessionToolLabel: "Session tool",
    targetLabel: "Archive target",
    commandLabel: "Command",
    recoveryLabel: "Recovery",
    globalCommentLabel: "Overall approval notes (optional)",
    globalCommentPlaceholder: "Add any global policy feedback or exceptions here; entering notes switches the action button to Adjust Plan.",
    emptyFilter: "No adjusted items or notes yet.",
    cleanSummary: "No edits made; confirming will run the exact commands listed above",
    dirtySummary: "{actions} action change(s) · {comments} note(s)",
    resetDefaults: "Reset defaults",
    approveBtn: "Approve & Execute Cleanup",
    reviseBtn: "Adjust Plan",
    submitting: "Submitting...",
    sentApprove: "Approved. The agent is re-verifying state and executing the cleanup plan.",
    sentRevise: "Feedback sent to the agent. This page will refresh automatically once the revised plan is ready.",
    savedOfflineTitle: "Feedback saved locally, but no live agent waiter is attached. Copy and send this receipt back to your agent:",
    copyReceipt: "Copy receipt",
    submitFailed: "Submission failed: ",
    stalePlan: "Plan revision changed; refreshing to the latest version...",
    offlineMode: "Offline read-only snapshot; open the local approval service URL to submit feedback.",
    offlineNotice: "Self-contained offline snapshot kept for audit records. Use the local approval URL for interactive review.",
    actions: {
      archive: "Archive to private dir",
      archive_session: "Archive via session tool",
      delete: "Delete directly",
      keep: "Keep as is",
      transition: "Transition to terminal",
    },
    actionGroups: {
      archive: {
        title: "Archive to Main Repository Private Directory",
        description: "Non-reproducible assets and session records moved without overwrite into the Git-ignored private archive.",
      },
      archive_session: {
        title: "Archive Session via Host Tool",
        description: "Use the corresponding host tool's native session-management capability (e.g., T3 thread organize or Antigravity conversation archive) to archive the session.",
      },
      delete: {
        title: "Delete Directly",
        description: "Reproducible test/acceptance data, screenshots, temporary services, and gate-verified branches or worktrees.",
      },
      transition: {
        title: "Transition Project-Management Work Items",
        description: "Confirmed bound work items with verified acceptance evidence moved to their workflow-resolved terminal state.",
      },
      keep: {
        title: "Keep As Is",
        description: "Items left untouched by default, including delegated remote choices, protected files, and safety-blocked entries.",
      },
      manual_sessions: {
        title: "Sessions Without Native Archive Tool (Manual Handling)",
        description: "These sessions belong to tools that do not expose a native archive capability and cannot be archived automatically; handle them manually in their respective tools.",
      },
    },
    risks: {
      LOW: "LOW",
      MEDIUM: "MEDIUM",
      HIGH: "HIGH",
    },
  },
};

const escapeHtml = (value) =>
  String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[char]);

const requireString = (value, field, allowEmpty = false) => {
  if (typeof value !== "string" || (!allowEmpty && !value.trim())) {
    throw new Error(`Invalid cleanup plan field: ${field}`);
  }
};

const validateSafeHttpUrl = (value, field) => {
  if (!value) return;
  requireString(value, field);
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`Invalid URL in ${field}`);
  }
  if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) {
    throw new Error(`Unsafe URL in ${field}`);
  }
};

export const computePlanHash = (plan) =>
  createHash("sha256").update(JSON.stringify(plan)).digest("hex");

export const validateCleanupPlan = (plan) => {
  if (!plan || typeof plan !== "object" || Array.isArray(plan)) {
    throw new Error("Cleanup plan must be a JSON object");
  }
  if (plan.schemaVersion !== 1) throw new Error("Cleanup plan schemaVersion must be 1");
  if (!["zh", "en"].includes(plan.language)) throw new Error("Cleanup plan language must be zh or en");
  if (!Number.isInteger(plan.revision) || plan.revision < 1) {
    throw new Error("Cleanup plan revision must be a positive integer");
  }
  requireString(plan.generatedAt, "generatedAt");

  const { delivery } = plan;
  if (!delivery || typeof delivery !== "object") throw new Error("Missing cleanup plan delivery metadata");
  requireString(delivery.id, "delivery.id");
  requireString(delivery.title, "delivery.title");
  requireString(delivery.summary, "delivery.summary");
  requireString(delivery.mainRepoRoot, "delivery.mainRepoRoot");
  requireString(delivery.archiveDir, "delivery.archiveDir");
  if (!delivery.pr || typeof delivery.pr !== "object") throw new Error("Missing delivery.pr");
  requireString(delivery.pr.state, "delivery.pr.state");
  validateSafeHttpUrl(delivery.pr.url || "", "delivery.pr.url");

  if (!Array.isArray(plan.categories) || plan.categories.length === 0) {
    throw new Error("Cleanup plan categories must be a non-empty array");
  }
  const categoryIds = new Set();
  for (const category of plan.categories) {
    if (!category || typeof category !== "object") throw new Error("Invalid category entry");
    requireString(category.id, "categories[].id");
    requireString(category.title, "categories[].title");
    if (categoryIds.has(category.id)) throw new Error(`Duplicate category id: ${category.id}`);
    categoryIds.add(category.id);
  }

  if (!Array.isArray(plan.items)) throw new Error("Cleanup plan items must be an array");
  const itemIds = new Set();
  for (const item of plan.items) {
    if (!item || typeof item !== "object") throw new Error("Invalid cleanup item");
    requireString(item.id, "items[].id");
    if (itemIds.has(item.id)) throw new Error(`Duplicate item id: ${item.id}`);
    itemIds.add(item.id);
    if (!categoryIds.has(item.category)) throw new Error(`Unknown item category: ${item.category}`);
    requireString(item.resourceType, `items[${item.id}].resourceType`);
    requireString(item.title, `items[${item.id}].title`);
    requireString(item.pathOrRef, `items[${item.id}].pathOrRef`);
    requireString(item.evidence, `items[${item.id}].evidence`);
    requireString(item.command, `items[${item.id}].command`);
    requireString(item.recovery, `items[${item.id}].recovery`);
    if (!VALID_ACTIONS.includes(item.defaultAction)) {
      throw new Error(`Invalid defaultAction for ${item.id}: ${item.defaultAction}`);
    }
    if (!Array.isArray(item.allowedActions) || item.allowedActions.length === 0) {
      throw new Error(`Invalid allowedActions for ${item.id}`);
    }
    for (const action of item.allowedActions) {
      if (!VALID_ACTIONS.includes(action)) throw new Error(`Invalid allowed action ${action} for ${item.id}`);
    }
    if (!item.allowedActions.includes(item.defaultAction)) {
      throw new Error(`defaultAction must be included in allowedActions for ${item.id}`);
    }
    if (!VALID_RISKS.includes(item.risk)) throw new Error(`Invalid risk for ${item.id}: ${item.risk}`);
    validateSafeHttpUrl(item.link || "", `items[${item.id}].link`);
    if (item.sessionArchiveUnsupported) {
      if (item.allowedActions.includes("archive_session")) {
        throw new Error(`Session item ${item.id} with sessionArchiveUnsupported cannot include archive_session`);
      }
      if (item.defaultAction !== "keep" || item.command !== "none") {
        throw new Error(`Unsupported-archive session ${item.id} must default to keep with Command: none`);
      }
    }
    if (item.blocked) {
      requireString(item.blockedReason, `items[${item.id}].blockedReason`);
      if (item.defaultAction !== "keep" || item.command !== "none") {
        throw new Error(`Blocked item ${item.id} must default to keep with Command: none`);
      }
    }
  }
};

export const validateDecisionSubmission = (plan, submission, expectedPlanHash) => {
  if (!submission || typeof submission !== "object" || Array.isArray(submission)) {
    throw Object.assign(new Error("Decision payload must be an object"), { statusCode: 400 });
  }
  if (submission.planHash !== expectedPlanHash) {
    throw Object.assign(new Error("Plan revision mismatch; refresh required"), { statusCode: 409 });
  }
  if (!Array.isArray(submission.items)) {
    throw Object.assign(new Error("Decision items must be an array"), { statusCode: 400 });
  }

  const submittedMap = new Map();
  for (const entry of submission.items) {
    if (!entry || typeof entry !== "object" || typeof entry.id !== "string") {
      throw Object.assign(new Error("Invalid submitted item entry"), { statusCode: 400 });
    }
    if (submittedMap.has(entry.id)) {
      throw Object.assign(new Error(`Duplicate submitted item: ${entry.id}`), { statusCode: 400 });
    }
    submittedMap.set(entry.id, entry);
  }

  const planIds = new Set(plan.items.map((item) => item.id));
  for (const submittedId of submittedMap.keys()) {
    if (!planIds.has(submittedId)) {
      throw Object.assign(new Error(`Unknown item id: ${submittedId}`), { statusCode: 400 });
    }
  }

  const globalComment = typeof submission.globalComment === "string" ? submission.globalComment.trim() : "";
  let changedCount = 0;
  let commentCount = globalComment.length > 0 ? 1 : 0;

  const normalizedItems = plan.items.map((planItem) => {
    const submitted = submittedMap.get(planItem.id);
    const selectedAction = submitted?.selectedAction ?? planItem.defaultAction;
    if (!planItem.allowedActions.includes(selectedAction)) {
      throw Object.assign(
        new Error(`Action "${selectedAction}" is not allowed for item ${planItem.id}`),
        { statusCode: 400 },
      );
    }
    const comment = typeof submitted?.comment === "string" ? submitted.comment.trim() : "";
    const changed = selectedAction !== planItem.defaultAction;
    if (changed) changedCount += 1;
    if (comment.length > 0) commentCount += 1;

    return {
      id: planItem.id,
      category: planItem.category,
      title: planItem.title,
      pathOrRef: planItem.pathOrRef,
      defaultAction: planItem.defaultAction,
      selectedAction,
      changed,
      comment,
    };
  });

  const isDirty = changedCount > 0 || commentCount > 0;
  const authoritativeMode = isDirty ? "revise" : "approve";
  if (submission.mode === "approve" && isDirty) {
    throw Object.assign(
      new Error("Modified plans or plans with comments must be submitted in revise mode"),
      { statusCode: 400 },
    );
  }

  return {
    schemaVersion: 1,
    mode: authoritativeMode,
    revision: plan.revision,
    planHash: expectedPlanHash,
    submittedAt: new Date().toISOString(),
    globalComment,
    changedCount,
    commentCount,
    items: normalizedItems,
  };
};

const resolveLabels = (language, overrides) => {
  const base = copy[language] || copy.zh;
  if (!overrides || typeof overrides !== "object") return base;
  return {
    ...base,
    ...overrides,
    actions: { ...base.actions, ...(overrides.actions || {}) },
    actionGroups: { ...base.actionGroups, ...(overrides.actionGroups || {}) },
    risks: { ...base.risks, ...(overrides.risks || {}) },
  };
};

const ACTION_ICONS = {
  archive: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="4" rx="1"></rect><path d="M5 8v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8"></path><path d="M10 12h4"></path></svg>`,
  archive_session: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a8 8 0 0 1-8 8H5l-2 2V12a8 8 0 1 1 18 0z"></path><path d="M9 11.5h6"></path><path d="M10 14.5h4"></path></svg>`,
  delete: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18"></path><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"></path><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path></svg>`,
  keep: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l7 3v5c0 4.6-2.9 8.7-7 10-4.1-1.3-7-5.4-7-10V6l7-3z"></path><path d="M9.5 12.2l1.7 1.7 3.5-3.6"></path></svg>`,
  transition: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><path d="M8.5 12.2l2.3 2.3 4.8-4.8"></path></svg>`,
};

const ACTION_DISPLAY_ORDER = ["archive", "archive_session", "transition", "delete", "keep"];

// Render only actions genuinely supported by this item so unsupported capabilities never appear.
const selectSupportedButtons = (allowedActions) =>
  ACTION_DISPLAY_ORDER.filter((action) => allowedActions.includes(action));

const resolveItemGroup = (item) =>
  item.sessionArchiveUnsupported && item.defaultAction === "keep"
    ? "manual_sessions"
    : item.defaultAction;

const renderItemRow = (item, labels, categoryTitle, originalIndex) => {
  const buttonSlots = selectSupportedButtons(item.allowedActions);
  const defaultGroup = resolveItemGroup(item);

  const actionButtons = buttonSlots
    .map((action) => {
      const active = action === item.defaultAction;
      const baseLabel = labels.actions[action] || action;
      const actionLabel = action === "archive_session" && item.sessionTool
        ? `${baseLabel}（${item.sessionTool}）`
        : baseLabel;
      return `<button type="button" class="action-icon-btn${active ? " is-active" : ""}" data-action="${escapeHtml(action)}" aria-label="${escapeHtml(actionLabel)}" aria-pressed="${active ? "true" : "false"}" title="${escapeHtml(actionLabel)}">${ACTION_ICONS[action] || ""}</button>`;
    })
    .join("");

  const riskClass = `pill-risk-${item.risk.toLowerCase()}`;
  const titleHtml = item.link
    ? `<a href="${escapeHtml(item.link)}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.title)}</a>`
    : escapeHtml(item.title);

  const sessionNamePill = item.sessionName
    ? `<span class="pill pill-session-name">${escapeHtml(`${labels.sessionNamePrefix}${item.sessionName}`)}</span>`
    : "";
  const sessionToolPill = item.sessionTool
    ? `<span class="pill ${item.sessionArchiveUnsupported ? "pill-session-tool-unsupported" : "pill-session-tool"}">${escapeHtml(`${labels.sessionToolPrefix}${item.sessionTool}`)}</span>`
    : "";
  const categoryPill = categoryTitle
    ? `<span class="pill pill-category">${escapeHtml(categoryTitle)}</span>`
    : "";
  const blockedPill = item.blocked ? `<span class="pill pill-blocked">${escapeHtml(labels.blockedTag)}</span>` : "";
  const machinePill = item.machine
    ? `<span class="pill pill-type">${escapeHtml(`${labels.machinePrefix}${item.machine}`)}</span>`
    : "";
  const blockedNote = item.blocked
    ? `<p class="item-blocked-note">${escapeHtml(item.blockedReason)}</p>`
    : "";
  const reasonHtml = item.classificationReason
    ? `<p class="item-reason">${escapeHtml(item.classificationReason)}</p>`
    : "";
  const sessionNameRow = item.sessionName
    ? `<div><dt>${escapeHtml(labels.sessionNameLabel)}</dt><dd>${escapeHtml(item.sessionName)}</dd></div>`
    : "";
  const sessionToolRow = item.sessionTool
    ? `<div><dt>${escapeHtml(labels.sessionToolLabel)}</dt><dd><code>${escapeHtml(item.sessionTool)}</code></dd></div>`
    : "";
  const targetRow = item.targetPath
    ? `<div><dt>${escapeHtml(labels.targetLabel)}</dt><dd><code>${escapeHtml(item.targetPath)}</code></dd></div>`
    : "";

  return `<li class="cleanup-item${item.blocked ? " is-blocked" : ""}" data-item-id="${escapeHtml(item.id)}" data-default-action="${escapeHtml(item.defaultAction)}" data-current-action="${escapeHtml(item.defaultAction)}" data-default-group="${escapeHtml(defaultGroup)}" data-category-id="${escapeHtml(item.category)}" data-original-index="${originalIndex}">
  <div class="item-main">
    <div class="item-controls">
      <div class="action-btn-group" data-btn-count="${buttonSlots.length}" role="group" aria-label="${escapeHtml(item.title)}">
        ${actionButtons}
      </div>
      <span class="action-active-caption">${escapeHtml(labels.actions[item.defaultAction] || item.defaultAction)}</span>
      <div class="action-confirm-hint" role="status" aria-live="polite" hidden></div>
      <button type="button" class="note-toggle-btn" aria-expanded="false">${escapeHtml(labels.addNote)}</button>
    </div>
    <div class="item-info">
      <div class="item-title-row">
        <h3 class="item-title">${titleHtml}</h3>
      </div>
      <div class="item-tags-row">
        <span class="pill pill-modified" hidden>${escapeHtml(labels.modifiedTag)}</span>
        <span class="pill ${riskClass}">${escapeHtml(labels.risks[item.risk] || item.risk)}</span>
        ${blockedPill}
        ${sessionNamePill}
        ${sessionToolPill}
        ${categoryPill}
        <span class="pill pill-type">${escapeHtml(item.resourceType)}</span>
        ${machinePill}
        <span class="pill pill-default">${escapeHtml(labels.defaultPrefix)}${escapeHtml(labels.actions[item.defaultAction] || item.defaultAction)}</span>
      </div>
      <div class="item-path-row">
        <code class="item-path">${escapeHtml(item.pathOrRef)}</code>
        <button type="button" class="copy-mini-btn" data-copy-value="${escapeHtml(item.pathOrRef)}">${escapeHtml(labels.copy)}</button>
      </div>
      ${reasonHtml}
      ${blockedNote}
      <div class="item-note-wrap" hidden>
        <textarea class="item-note-input" rows="2" placeholder="${escapeHtml(labels.notePlaceholder)}" aria-label="${escapeHtml(item.title)}"></textarea>
      </div>
      <details class="item-details">
        <summary>${escapeHtml(labels.detailsSummary)}</summary>
        <dl class="detail-grid">
          <div><dt>${escapeHtml(labels.evidenceLabel)}</dt><dd>${escapeHtml(item.evidence)}</dd></div>
          ${sessionNameRow}
          ${sessionToolRow}
          ${targetRow}
          <div><dt>${escapeHtml(labels.commandLabel)}</dt><dd><pre><code>${escapeHtml(item.command)}</code></pre></dd></div>
          <div><dt>${escapeHtml(labels.recoveryLabel)}</dt><dd>${escapeHtml(item.recovery)}</dd></div>
        </dl>
      </details>
    </div>
  </div>
</li>`;
};

export const renderCleanupApprovalHtml = (plan, options = {}) => {
  validateCleanupPlan(plan);
  const { live = false, planHash = computePlanHash(plan), labels: labelOverrides } = options;
  const labels = resolveLabels(plan.language, labelOverrides);
  const scriptSource = live ? bundledJs : offlineJs;
  const scriptHash = createHash("sha256").update(scriptSource).digest("base64");
  const csp = live
    ? `default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${scriptHash}'; connect-src 'self'; base-uri 'none'; form-action 'none'`
    : `default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${scriptHash}'; connect-src 'none'; base-uri 'none'; form-action 'none'`;

  const counts = { archive: 0, archive_session: 0, delete: 0, keep: 0, transition: 0, manual_sessions: 0, blocked: 0 };
  for (const item of plan.items) {
    counts[item.defaultAction] = (counts[item.defaultAction] || 0) + 1;
    if (item.sessionArchiveUnsupported) counts.manual_sessions += 1;
    if (item.blocked) counts.blocked += 1;
  }

  const { delivery } = plan;
  const prLabel = delivery.pr.number
    ? `PR #${delivery.pr.number} · ${delivery.pr.state === "merged" ? labels.prMerged : delivery.pr.state}`
    : delivery.pr.state;
  const prPill = delivery.pr.url
    ? `<a class="pr-pill" href="${escapeHtml(delivery.pr.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(prLabel)}</a>`
    : `<span class="pr-pill">${escapeHtml(prLabel)}</span>`;

  const branchFlow = delivery.pr.baseBranch && delivery.pr.headBranch
    ? `${delivery.pr.baseBranch} ← ${delivery.pr.remote ? `${delivery.pr.remote}/` : ""}${delivery.pr.headBranch}`
    : "";

  const revisionNotesHtml = plan.revisionNotes
    ? `<div class="revision-banner"><strong>${escapeHtml(labels.revisionNotes)}</strong>${escapeHtml(plan.revisionNotes)}</div>`
    : "";

  const categoryTitleMap = new Map(plan.categories.map((category) => [category.id, category.title]));
  const hasSessionArchiveOption = plan.items.some((item) => item.allowedActions.includes("archive_session"));
  const hasTransitionOption = plan.items.some((item) => item.allowedActions.includes("transition"));
  const hasManualSessions = plan.items.some((item) => Boolean(item.sessionArchiveUnsupported));
  const groupOrder = [
    "archive",
    ...(hasSessionArchiveOption ? ["archive_session"] : []),
    "delete",
    ...(hasTransitionOption ? ["transition"] : []),
    "keep",
    ...(hasManualSessions ? ["manual_sessions"] : []),
  ];
  let visibleGroupIndex = 0;

  // Render every eligible action group container (empty ones start hidden) so moving an item immediately lands in its target group.
  const actionGroupsHtml = groupOrder
    .map((groupId) => {
      const groupItems = plan.items
        .map((item, idx) => ({ item, idx }))
        .filter(({ item }) => resolveItemGroup(item) === groupId);
      const isEmpty = groupItems.length === 0;
      if (!isEmpty) visibleGroupIndex += 1;
      const indexText = String(isEmpty ? 0 : visibleGroupIndex).padStart(2, "0");
      const meta = labels.actionGroups[groupId] || { title: labels.actions[groupId] || groupId, description: "" };
      const descHtml = meta.description
        ? `<p class="action-group-desc">${escapeHtml(meta.description)}</p>`
        : "";
      return `<section class="action-group" data-action-group="${escapeHtml(groupId)}"${isEmpty ? " hidden" : ""}>
  <header class="action-group-head">
    <div>
      <div class="action-group-title-wrap">
        <span class="action-group-index">${indexText}</span>
        <h2>${escapeHtml(meta.title)}</h2>
      </div>
      ${descHtml}
    </div>
    <span class="action-group-count">${groupItems.length} ${escapeHtml(labels.itemsUnit)}</span>
  </header>
  <ul class="item-list">
    ${groupItems.map(({ item, idx }) => renderItemRow(item, labels, categoryTitleMap.get(item.category) || "", idx)).join("\n")}
  </ul>
</section>`;
    })
    .join("\n");

  const sessionArchiveStat = counts.archive_session > 0 || hasSessionArchiveOption
    ? `<span class="stat-pill"><span class="stat-dot is-archive-session"></span>${escapeHtml(labels.statArchiveSession)} <strong data-stat-count="archive_session">${counts.archive_session}</strong></span>`
    : "";

  const transitionStat = counts.transition > 0 || hasTransitionOption
    ? `<span class="stat-pill"><span class="stat-dot is-transition"></span>${escapeHtml(labels.statTransition)} <strong data-stat-count="transition">${counts.transition}</strong></span>`
    : "";

  const manualSessionsStat = counts.manual_sessions > 0
    ? `<span class="stat-pill"><span class="stat-dot is-manual-sessions"></span>${escapeHtml(labels.statManualSessions)} <strong>${counts.manual_sessions}</strong></span>`
    : "";

  const blockedStat = counts.blocked > 0
    ? `<span class="stat-pill"><span class="stat-dot is-blocked"></span>${escapeHtml(labels.statBlocked)} <strong>${counts.blocked}</strong></span>`
    : "";

  const liveBadgeText = live ? labels.liveConnected : labels.offlineSnapshot;
  const offlineFooter = live ? "" : `<p class="offline-footer">${escapeHtml(labels.offlineNotice)}</p>`;

  const dataAttrs = [
    `data-cleanup-app="true"`,
    `data-live="${live ? "true" : "false"}"`,
    `data-plan-hash="${escapeHtml(planHash)}"`,
    `data-revision="${plan.revision}"`,
    `data-copy-approve-btn="${escapeHtml(labels.approveBtn)}"`,
    `data-copy-revise-btn="${escapeHtml(labels.reviseBtn)}"`,
    `data-copy-submitting="${escapeHtml(labels.submitting)}"`,
    `data-copy-clean-summary="${escapeHtml(labels.cleanSummary)}"`,
    `data-copy-dirty-summary="${escapeHtml(labels.dirtySummary)}"`,
    `data-copy-add-note="${escapeHtml(labels.addNote)}"`,
    `data-copy-edit-note="${escapeHtml(labels.editNote)}"`,
    `data-copy-copied="${escapeHtml(labels.copied)}"`,
    `data-copy-copy="${escapeHtml(labels.copy)}"`,
    `data-copy-expand-all="${escapeHtml(labels.expandAll)}"`,
    `data-copy-collapse-all="${escapeHtml(labels.collapseAll)}"`,
    `data-copy-items-unit="${escapeHtml(labels.itemsUnit)}"`,
    `data-copy-confirm-hint="${escapeHtml(labels.confirmHint)}"`,
    `data-copy-moved-toast="${escapeHtml(labels.movedToast)}"`,
    `data-copy-jump-to-moved="${escapeHtml(labels.jumpToMoved)}"`,
    `data-copy-action-archive="${escapeHtml(labels.actions.archive)}"`,
    `data-copy-action-archive-session="${escapeHtml(labels.actions.archive_session)}"`,
    `data-copy-action-delete="${escapeHtml(labels.actions.delete)}"`,
    `data-copy-action-keep="${escapeHtml(labels.actions.keep)}"`,
    `data-copy-action-transition="${escapeHtml(labels.actions.transition)}"`,
    `data-copy-sent-approve="${escapeHtml(labels.sentApprove)}"`,
    `data-copy-sent-revise="${escapeHtml(labels.sentRevise)}"`,
    `data-copy-saved-offline-title="${escapeHtml(labels.savedOfflineTitle)}"`,
    `data-copy-submit-failed="${escapeHtml(labels.submitFailed)}"`,
    `data-copy-stale-plan="${escapeHtml(labels.stalePlan)}"`,
    `data-copy-offline-mode="${escapeHtml(labels.offlineMode)}"`,
    `data-copy-live-connected="${escapeHtml(labels.liveConnected)}"`,
    `data-copy-live-disconnected="${escapeHtml(labels.liveDisconnected)}"`,
    `data-copy-live-error="${escapeHtml(labels.liveError)}"`,
  ].join(" ");

  return `<!DOCTYPE html>
<html lang="${plan.language === "en" ? "en" : "zh-CN"}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="${csp}">
  <meta name="cleanup-plan-hash" content="${escapeHtml(planHash)}">
  <meta name="cleanup-plan-revision" content="${plan.revision}">
  <title>${escapeHtml(delivery.title)} · ${escapeHtml(labels.pageTitle)}</title>
  <style>${bundledCss}</style>
</head>
<body>
  <div class="top-accent" aria-hidden="true"></div>
  <main class="page" ${dataAttrs}>
    <div class="masthead">
      <span class="brand-mark"><span class="brand-dot" aria-hidden="true"></span>${escapeHtml(labels.brand)}</span>
      <div class="header-meta-right">
        <span class="rev-pill">${escapeHtml(`${labels.revPrefix}${plan.revision}`)}</span>
        <span id="live-indicator" class="live-indicator${live ? "" : " is-offline"}">${escapeHtml(liveBadgeText)}</span>
      </div>
    </div>

    <header class="hero">
      <div class="hero-title-row">
        <h1>${escapeHtml(delivery.title)}</h1>
        ${prPill}
      </div>
      <p class="hero-summary">${escapeHtml(delivery.summary)}</p>
      <dl class="facts-grid">
        ${delivery.repository ? `<div><dt>${escapeHtml(labels.repository)}</dt><dd><code>${escapeHtml(delivery.repository)}</code></dd></div>` : ""}
        ${branchFlow ? `<div><dt>${escapeHtml(labels.branchFlow)}</dt><dd><code>${escapeHtml(branchFlow)}</code></dd></div>` : ""}
        <div><dt>${escapeHtml(labels.archiveDir)}</dt><dd><code>${escapeHtml(delivery.archiveDir)}</code></dd></div>
        <div><dt>${escapeHtml(labels.generatedAt)}</dt><dd><time>${escapeHtml(plan.generatedAt)}</time></dd></div>
      </dl>
      ${revisionNotesHtml}
    </header>

    <section class="summary-strip" aria-label="Cleanup summary">
      <div class="stat-pills">
        <span class="stat-pill"><span class="stat-dot is-archive"></span>${escapeHtml(labels.statArchive)} <strong data-stat-count="archive">${counts.archive}</strong></span>
        ${sessionArchiveStat}
        <span class="stat-pill"><span class="stat-dot is-delete"></span>${escapeHtml(labels.statDelete)} <strong data-stat-count="delete">${counts.delete}</strong></span>
        <span class="stat-pill"><span class="stat-dot is-keep"></span>${escapeHtml(labels.statKeep)} <strong data-stat-count="keep">${counts.keep}</strong></span>
        ${transitionStat}
        ${manualSessionsStat}
        ${blockedStat}
      </div>
      <div class="toolbar-actions">
        <button type="button" id="filter-modified-btn" class="ghost-btn" aria-pressed="false">${escapeHtml(labels.filterModified)}</button>
        <button type="button" id="toggle-commands-btn" class="ghost-btn" aria-pressed="false">${escapeHtml(labels.expandAll)}</button>
      </div>
    </section>

    <section id="feedback-banner" class="feedback-banner" role="status" aria-live="polite" hidden>
      <div class="feedback-head">
        <span id="feedback-title" class="feedback-title"></span>
      </div>
      <div id="feedback-receipt-wrap" class="feedback-receipt" hidden>
        <code id="feedback-receipt-code"></code>
        <button type="button" id="copy-receipt-btn" class="ghost-btn">${escapeHtml(labels.copyReceipt)}</button>
      </div>
    </section>

    <div class="action-groups">
      ${actionGroupsHtml}
    </div>
    <p id="empty-filter-note" class="empty-filter-note" hidden>${escapeHtml(labels.emptyFilter)}</p>

    <section class="global-comment-section">
      <label for="global-comment-input">${escapeHtml(labels.globalCommentLabel)}</label>
      <textarea id="global-comment-input" class="global-comment-input" rows="3" placeholder="${escapeHtml(labels.globalCommentPlaceholder)}"></textarea>
    </section>

    ${offlineFooter}

    <div id="move-toast" class="move-toast" role="status" aria-live="polite" hidden>
      <span id="move-toast-text"></span>
      <button type="button" id="move-toast-jump" class="move-toast-jump">${escapeHtml(labels.jumpToMoved)}</button>
    </div>

    <div id="decision-bar" class="decision-bar">
      <div class="decision-bar-inner">
        <div id="decision-bar-default" class="decision-bar-default">
          <div class="decision-summary">
            <span id="decision-summary-text">${escapeHtml(labels.cleanSummary)}</span>
            <button type="button" id="reset-defaults-btn" class="reset-btn" hidden>${escapeHtml(labels.resetDefaults)}</button>
          </div>
          <button type="button" id="primary-decision-btn" class="primary-cta" data-mode="approve">
            <span id="primary-decision-label">${escapeHtml(labels.approveBtn)}</span>
            <span id="primary-decision-badge" class="cta-badge" hidden>0</span>
          </button>
        </div>
        <div id="decision-bar-receipt" class="decision-bar-receipt" role="status" aria-live="polite" hidden>
          <div class="decision-receipt-copy">
            <span id="bar-receipt-title" class="decision-receipt-title"></span>
            <code id="bar-receipt-code" class="decision-receipt-code"></code>
          </div>
          <button type="button" id="bar-copy-receipt-btn" class="primary-cta decision-receipt-btn">${escapeHtml(labels.copyReceipt)}</button>
        </div>
      </div>
    </div>
  </main>
  <script>${scriptSource}</script>
</body>
</html>`;
};

export const renderCleanupPlanFile = async ({ planPath, outputPath }) => {
  if (!path.isAbsolute(planPath) || !path.isAbsolute(outputPath)) {
    throw new Error("Both --plan and --output must be absolute paths");
  }
  const resolvedPlan = await realpath(planPath);
  const resolvedOutputDir = await realpath(path.dirname(outputPath)).catch(async () => {
    await mkdir(path.dirname(outputPath), { recursive: true });
    return realpath(path.dirname(outputPath));
  });
  const resolvedOutput = path.join(resolvedOutputDir, path.basename(outputPath));
  if (resolvedPlan === resolvedOutput) throw new Error("--output must not overwrite --plan");

  const plan = JSON.parse(await readFile(resolvedPlan, "utf8"));
  const planHash = computePlanHash(plan);
  const html = renderCleanupApprovalHtml(plan, { live: false, planHash });
  const tempPath = `${resolvedOutput}.${randomUUID()}.tmp`;
  try {
    await writeFile(tempPath, html, { encoding: "utf8", mode: 0o600, flag: "wx" });
    await rename(tempPath, resolvedOutput);
  } catch (error) {
    await unlink(tempPath).catch(() => {});
    throw error;
  }
  const verified = await readFile(resolvedOutput, "utf8");
  if (!verified.includes(planHash)) throw new Error("Rendered cleanup HTML read-back verification failed");

  return {
    outputPath: resolvedOutput,
    revision: plan.revision,
    planHash,
    itemCount: plan.items.length,
  };
};

const main = async () => {
  const args = process.argv.slice(2);
  const flags = new Map();
  for (let i = 0; i < args.length; i += 2) {
    if (!["--plan", "--output"].includes(args[i]) || !args[i + 1] || flags.has(args[i])) {
      throw new Error("Usage: render-cleanup-plan.mjs --plan <abs-json> --output <abs-html>");
    }
    flags.set(args[i], args[i + 1]);
  }
  if (!flags.has("--plan") || !flags.has("--output")) {
    throw new Error("Both --plan and --output are required");
  }
  const receipt = await renderCleanupPlanFile({
    planPath: flags.get("--plan"),
    outputPath: flags.get("--output"),
  });
  process.stdout.write(`${JSON.stringify(receipt)}\n`);
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
