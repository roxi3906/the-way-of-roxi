(() => {
  const root = document.querySelector("[data-cleanup-app]");
  if (!root) return;

  const isLive = root.dataset.live === "true";
  const planHash = root.dataset.planHash || "";
  const revision = Number(root.dataset.revision || "1");

  const copy = {
    approveBtn: root.dataset.copyApproveBtn || "批准并执行清理",
    reviseBtn: root.dataset.copyReviseBtn || "调整方案",
    submitting: root.dataset.copySubmitting || "正在提交...",
    cleanSummary: root.dataset.copyCleanSummary || "方案未修改，确认后将按精确命令执行",
    dirtySummary: root.dataset.copyDirtySummary || "已修改 {actions} 项方案 · {comments} 条意见",
    addNote: root.dataset.copyAddNote || "添加意见",
    editNote: root.dataset.copyEditNote || "编辑意见",
    copied: root.dataset.copyCopied || "已复制",
    copy: root.dataset.copyCopy || "复制",
    expandAll: root.dataset.copyExpandAll || "展开全部命令",
    collapseAll: root.dataset.copyCollapseAll || "收起全部命令",
    itemsUnit: root.dataset.copyItemsUnit || "项",
    confirmHint: root.dataset.copyConfirmHint || "再次点击确认改为「{action}」",
    movedToast: root.dataset.copyMovedToast || "已移出原分组并移至「{group}」",
    jumpToMoved: root.dataset.copyJumpToMoved || "定位查看",
    sentApprove: root.dataset.copySentApprove || "已批准，Agent 正在二次复核并执行清理。",
    sentRevise: root.dataset.copySentRevise || "调整意见已发送给 Agent，正在重新整理方案，页面将在修订完成后自动刷新。",
    savedOfflineTitle: root.dataset.copySavedOfflineTitle || "审批意见已保存至本地文件，请将以下回执发给 Agent 继续处理：",
    submitFailed: root.dataset.copySubmitFailed || "提交失败：",
    stalePlan: root.dataset.copyStalePlan || "方案已更新，正在刷新至最新版本...",
    offlineMode: root.dataset.copyOfflineMode || "当前为离线只读快照，请通过本地审批服务链接提交审批。",
    liveConnected: root.dataset.copyLiveConnected || "实时同步已连接",
    liveDisconnected: root.dataset.copyLiveDisconnected || "连接已断开，正在重连",
    liveError: root.dataset.copyLiveError || "刷新异常，当前显示上一有效版本",
    actionLabels: {
      archive: root.dataset.copyActionArchive || "归档至私有目录",
      archive_session: root.dataset.copyActionArchiveSession || "通过工具归档会话",
      delete: root.dataset.copyActionDelete || "直接删除",
      keep: root.dataset.copyActionKeep || "保留现状",
      transition: root.dataset.copyActionTransition || "流转至终态",
    },
  };

  const rows = Array.from(root.querySelectorAll(".cleanup-item"));
  const sections = Array.from(root.querySelectorAll(".action-group"));
  const sectionByAction = new Map(sections.map((section) => [section.dataset.actionGroup, section]));
  const globalInput = document.getElementById("global-comment-input");
  const primaryBtn = document.getElementById("primary-decision-btn");
  const primaryLabel = document.getElementById("primary-decision-label");
  const primaryBadge = document.getElementById("primary-decision-badge");
  const decisionBar = document.getElementById("decision-bar");
  const decisionBarDefault = document.getElementById("decision-bar-default");
  const decisionBarReceipt = document.getElementById("decision-bar-receipt");
  const barReceiptTitle = document.getElementById("bar-receipt-title");
  const barReceiptCode = document.getElementById("bar-receipt-code");
  const barCopyReceiptBtn = document.getElementById("bar-copy-receipt-btn");
  const summaryEl = document.getElementById("decision-summary-text");
  const resetBtn = document.getElementById("reset-defaults-btn");
  const filterModifiedBtn = document.getElementById("filter-modified-btn");
  const toggleCommandsBtn = document.getElementById("toggle-commands-btn");
  const emptyFilterNote = document.getElementById("empty-filter-note");
  const feedbackBanner = document.getElementById("feedback-banner");
  const feedbackTitle = document.getElementById("feedback-title");
  const feedbackReceiptWrap = document.getElementById("feedback-receipt-wrap");
  const feedbackReceiptCode = document.getElementById("feedback-receipt-code");
  const copyReceiptBtn = document.getElementById("copy-receipt-btn");
  const liveIndicator = document.getElementById("live-indicator");
  const moveToast = document.getElementById("move-toast");
  const moveToastText = document.getElementById("move-toast-text");
  const moveToastJump = document.getElementById("move-toast-jump");

  let onlyModified = false;
  let allExpanded = false;
  let submitted = false;
  let armed = null;
  let toastTimer = null;
  let lastMovedRow = null;

  const formatText = (template, vars) =>
    template.replace(/\{(\w+)\}/g, (_, key) => String(vars[key] ?? ""));

  // Track sticky group headings so each header gains a bottom shadow strictly while pinned.
  const bindStickyHeadings = () => {
    const tracked = Array.from(root.querySelectorAll(".action-group-head")).map((heading) => {
      const anchor = document.createElement("span");
      anchor.className = "sticky-anchor";
      heading.before(anchor);
      return { heading, anchor };
    });
    if (tracked.length === 0) return () => {};

    let scheduled = false;
    const updateSticky = () => {
      scheduled = false;
      const states = tracked.map(({ heading, anchor }) => {
        if (heading.closest(".action-group")?.hidden) return false;
        const top = parseFloat(getComputedStyle(heading).top) || 0;
        const anchorTop = anchor.getBoundingClientRect().top;
        const headingTop = heading.getBoundingClientRect().top;
        return anchorTop < top - 0.5 && Math.abs(headingTop - top) < 1.5;
      });
      tracked.forEach(({ heading }, index) => {
        heading.classList.toggle("is-stuck", states[index]);
      });
    };

    const scheduleSticky = () => {
      if (!scheduled) {
        scheduled = true;
        requestAnimationFrame(updateSticky);
      }
    };

    window.addEventListener("scroll", scheduleSticky, { passive: true });
    window.addEventListener("resize", scheduleSticky);
    if (typeof ResizeObserver !== "undefined") {
      new ResizeObserver(scheduleSticky).observe(root);
    }
    scheduleSticky();
    return scheduleSticky;
  };

  const refreshSticky = bindStickyHeadings();

  const clearArmed = () => {
    if (!armed) return;
    clearTimeout(armed.timer);
    armed.button.classList.remove("is-armed");
    const hint = armed.row.querySelector(".action-confirm-hint");
    if (hint) {
      hint.hidden = true;
      hint.textContent = "";
      delete hint.dataset.targetAction;
    }
    armed = null;
    refreshSticky();
  };

  const armActionChange = (row, button, targetAction) => {
    clearArmed();
    button.classList.add("is-armed");
    const hint = row.querySelector(".action-confirm-hint");
    if (hint) {
      hint.textContent = formatText(copy.confirmHint, {
        action: copy.actionLabels[targetAction] || targetAction,
      });
      hint.dataset.targetAction = targetAction;
      hint.hidden = false;
    }
    armed = {
      row,
      button,
      targetAction,
      timer: setTimeout(() => clearArmed(), 6500),
    };
    refreshSticky();
  };

  const showMoveToast = (row, targetAction) => {
    if (!moveToast || !moveToastText) return;
    const targetSection = sectionByAction.get(targetAction);
    const groupTitle = targetSection?.querySelector("h2")?.textContent || copy.actionLabels[targetAction] || targetAction;
    moveToastText.textContent = formatText(copy.movedToast, { group: groupTitle });
    lastMovedRow = row;
    moveToast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      moveToast.hidden = true;
    }, 4500);
  };

  const readRowState = (row) => {
    const note = row.querySelector(".item-note-input");
    const defaultAction = row.dataset.defaultAction || "keep";
    const selectedAction = row.dataset.currentAction || defaultAction;
    const comment = note ? note.value.trim() : "";
    const actionChanged = selectedAction !== defaultAction;
    return {
      id: row.dataset.itemId || "",
      defaultAction,
      selectedAction,
      actionChanged,
      comment,
      modified: actionChanged || comment.length > 0,
    };
  };

  const updateCounts = (states) => {
    const counts = { archive: 0, archive_session: 0, delete: 0, keep: 0, transition: 0 };
    for (const state of states) {
      if (Object.hasOwn(counts, state.selectedAction)) counts[state.selectedAction] += 1;
    }
    for (const [action, value] of Object.entries(counts)) {
      const target = root.querySelector(`[data-stat-count="${action}"]`);
      if (target) target.textContent = String(value);
    }
  };

  const syncGroupsAndVisibility = () => {
    let visibleItems = 0;
    let visibleGroupIndex = 0;

    for (const section of sections) {
      let sectionVisible = 0;
      const sectionRows = section.querySelectorAll(".cleanup-item");
      for (const row of sectionRows) {
        const show = !onlyModified || row.classList.contains("is-modified");
        row.hidden = !show;
        if (show) {
          sectionVisible += 1;
          visibleItems += 1;
        }
      }
      section.hidden = sectionVisible === 0;

      const countEl = section.querySelector(".action-group-count");
      if (countEl) countEl.textContent = `${sectionVisible} ${copy.itemsUnit}`;

      if (sectionVisible > 0) {
        visibleGroupIndex += 1;
        const idxEl = section.querySelector(".action-group-index");
        if (idxEl) idxEl.textContent = String(visibleGroupIndex).padStart(2, "0");
      }
    }

    if (emptyFilterNote) emptyFilterNote.hidden = !(onlyModified && visibleItems === 0);
    refreshSticky();
  };

  // Recompute per-row button states, summary counters, and the bottom CTA button state.
  const syncState = () => {
    const states = [];
    let actionChanges = 0;
    let commentCount = 0;

    for (const row of rows) {
      const state = readRowState(row);
      states.push(state);
      if (state.actionChanged) actionChanges += 1;
      if (state.comment.length > 0) commentCount += 1;

      row.classList.toggle("is-modified", state.modified);

      for (const button of row.querySelectorAll(".action-icon-btn")) {
        const active = button.dataset.action === state.selectedAction;
        button.classList.toggle("is-active", active);
        button.setAttribute("aria-pressed", String(active));
      }

      const caption = row.querySelector(".action-active-caption");
      if (caption) caption.textContent = copy.actionLabels[state.selectedAction] || state.selectedAction;

      const modifiedPill = row.querySelector(".pill-modified");
      if (modifiedPill) modifiedPill.hidden = !state.actionChanged;

      const noteBtn = row.querySelector(".note-toggle-btn");
      if (noteBtn) {
        noteBtn.classList.toggle("has-note", state.comment.length > 0);
        noteBtn.textContent = state.comment.length > 0 ? copy.editNote : copy.addNote;
      }
    }

    const globalComment = globalInput ? globalInput.value.trim() : "";
    if (globalComment.length > 0) commentCount += 1;

    const totalChanges = actionChanges + commentCount;
    const isDirty = totalChanges > 0;

    updateCounts(states);
    syncGroupsAndVisibility();

    if (summaryEl) {
      summaryEl.textContent = isDirty
        ? formatText(copy.dirtySummary, { actions: actionChanges, comments: commentCount })
        : copy.cleanSummary;
    }

    if (resetBtn) resetBtn.hidden = !isDirty || submitted;

    if (primaryBtn && primaryLabel && primaryBadge) {
      primaryBtn.classList.toggle("is-revise", isDirty);
      primaryBtn.dataset.mode = isDirty ? "revise" : "approve";
      if (!submitted) {
        primaryLabel.textContent = isDirty ? copy.reviseBtn : copy.approveBtn;
      }
      primaryBadge.hidden = !isDirty;
      primaryBadge.textContent = String(totalChanges);
    }

    return { states, actionChanges, commentCount, globalComment, isDirty };
  };

  // Immediately move an item out of its current cleanup group into the target action group.
  const commitActionChange = (row, targetAction, { notify = true } = {}) => {
    clearArmed();
    row.dataset.currentAction = targetAction;

    const targetGroupId =
      targetAction === row.dataset.defaultAction && row.dataset.defaultGroup
        ? row.dataset.defaultGroup
        : targetAction;
    const targetSection = sectionByAction.get(targetGroupId);
    const targetList = targetSection?.querySelector(".item-list");
    if (targetList && row.parentElement !== targetList) {
      targetList.appendChild(row);
      row.classList.remove("is-just-moved");
      void row.offsetWidth;
      row.classList.add("is-just-moved");
      if (notify) showMoveToast(row, targetGroupId);
    }
    syncState();
  };

  // When the agent waiter has timed out, replace the bottom approve button in place with the copyable receipt bar.
  const replaceDecisionBarWithReceipt = (title, receipt) => {
    if (!decisionBar || !decisionBarDefault || !decisionBarReceipt) {
      showFeedback({ tone: "warn", title, receipt });
      return;
    }
    decisionBarDefault.hidden = true;
    decisionBarReceipt.hidden = false;
    decisionBar.classList.add("is-timeout-receipt");
    if (barReceiptTitle) barReceiptTitle.textContent = title;
    if (barReceiptCode) barReceiptCode.textContent = receipt;
    if (feedbackBanner) feedbackBanner.hidden = true;
  };

  const showFeedback = ({ tone = "info", title, receipt = "" }) => {
    if (!feedbackBanner || !feedbackTitle) return;
    feedbackBanner.hidden = false;
    feedbackBanner.classList.toggle("is-warn", tone === "warn");
    feedbackBanner.classList.toggle("is-error", tone === "error");
    feedbackTitle.textContent = title;
    if (feedbackReceiptWrap && feedbackReceiptCode) {
      feedbackReceiptWrap.hidden = !receipt;
      feedbackReceiptCode.textContent = receipt;
    }
    feedbackBanner.scrollIntoView({ behavior: "smooth", block: "nearest" });
  };

  const copyText = async (text, button) => {
    try {
      await navigator.clipboard.writeText(text);
      const prev = button.textContent;
      button.textContent = copy.copied;
      setTimeout(() => {
        button.textContent = prev;
      }, 1500);
    } catch {
      const target = document.createElement("textarea");
      target.value = text;
      target.style.position = "fixed";
      target.style.opacity = "0";
      document.body.appendChild(target);
      target.select();
      document.execCommand("copy");
      document.body.removeChild(target);
    }
  };

  const setFormLocked = (locked) => {
    submitted = locked;
    clearArmed();
    if (primaryBtn) primaryBtn.disabled = locked;
    if (resetBtn) resetBtn.hidden = locked || !syncState().isDirty;
    for (const control of root.querySelectorAll(".action-icon-btn, .item-note-input, #global-comment-input")) {
      if (locked) {
        if (!control.disabled) control.dataset.wasEnabled = "true";
        control.disabled = true;
      } else if (control.dataset.wasEnabled === "true") {
        control.disabled = false;
        delete control.dataset.wasEnabled;
      }
    }
  };

  const submitDecision = async () => {
    const current = syncState();
    if (!isLive) {
      showFeedback({ tone: "warn", title: copy.offlineMode });
      return;
    }

    const mode = current.isDirty ? "revise" : "approve";
    const payload = {
      planHash,
      revision,
      mode,
      globalComment: current.globalComment,
      items: current.states.map((item) => ({
        id: item.id,
        selectedAction: item.selectedAction,
        comment: item.comment,
      })),
    };

    setFormLocked(true);
    if (primaryLabel) primaryLabel.textContent = copy.submitting;

    try {
      const response = await fetch("/api/decision", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const result = await response.json().catch(() => ({}));
      if (response.status === 409) {
        showFeedback({ tone: "warn", title: copy.stalePlan });
        setTimeout(() => location.reload(), 600);
        return;
      }
      if (!response.ok || !result.ok) {
        throw new Error(result.error || `HTTP ${response.status}`);
      }

      if (result.agentListening) {
        showFeedback({
          tone: "info",
          title: result.mode === "revise" ? copy.sentRevise : copy.sentApprove,
        });
        if (primaryLabel) {
          primaryLabel.textContent = result.mode === "revise" ? copy.reviseBtn : copy.approveBtn;
        }
      } else {
        replaceDecisionBarWithReceipt(copy.savedOfflineTitle, result.receiptCommand || "");
      }
    } catch (error) {
      setFormLocked(false);
      syncState();
      showFeedback({
        tone: "error",
        title: `${copy.submitFailed}${error instanceof Error ? error.message : String(error)}`,
      });
    }
  };

  const bindRowEvents = () => {
    for (const row of rows) {
      const noteToggle = row.querySelector(".note-toggle-btn");
      const noteWrap = row.querySelector(".item-note-wrap");
      const noteInput = row.querySelector(".item-note-input");
      const copyBtn = row.querySelector(".copy-mini-btn");

      for (const button of row.querySelectorAll(".action-icon-btn")) {
        button.addEventListener("click", (event) => {
          event.stopPropagation();
          if (submitted || button.disabled) return;
          const targetAction = button.dataset.action || "";
          const currentAction = row.dataset.currentAction || row.dataset.defaultAction || "keep";
          if (targetAction === currentAction) {
            clearArmed();
            return;
          }
          if (armed && armed.row === row && armed.targetAction === targetAction) {
            commitActionChange(row, targetAction, { notify: true });
          } else {
            armActionChange(row, button, targetAction);
          }
        });
      }

      noteInput?.addEventListener("input", () => syncState());
      noteToggle?.addEventListener("click", () => {
        if (!noteWrap) return;
        const willOpen = noteWrap.hidden;
        noteWrap.hidden = !willOpen;
        noteToggle.setAttribute("aria-expanded", String(willOpen));
        if (willOpen) noteInput?.focus();
        refreshSticky();
      });
      copyBtn?.addEventListener("click", () => {
        const text = copyBtn.dataset.copyValue || "";
        if (text) void copyText(text, copyBtn);
      });
    }

    document.addEventListener("click", (event) => {
      if (armed && !event.target.closest?.(".action-btn-group")) clearArmed();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") clearArmed();
    });
  };

  const bindToolbarEvents = () => {
    globalInput?.addEventListener("input", () => syncState());

    resetBtn?.addEventListener("click", () => {
      clearArmed();
      const sorted = [...rows].sort(
        (a, b) => Number(a.dataset.originalIndex || "0") - Number(b.dataset.originalIndex || "0"),
      );
      for (const row of sorted) {
        const defaultAction = row.dataset.defaultAction || "keep";
        const defaultGroup = row.dataset.defaultGroup || defaultAction;
        row.dataset.currentAction = defaultAction;
        const targetList = sectionByAction.get(defaultGroup)?.querySelector(".item-list");
        if (targetList) targetList.appendChild(row);
        row.classList.remove("is-just-moved");

        const noteInput = row.querySelector(".item-note-input");
        const noteWrap = row.querySelector(".item-note-wrap");
        const noteToggle = row.querySelector(".note-toggle-btn");
        if (noteInput) noteInput.value = "";
        if (noteWrap) noteWrap.hidden = true;
        noteToggle?.setAttribute("aria-expanded", "false");
      }
      if (globalInput) globalInput.value = "";
      if (moveToast) moveToast.hidden = true;
      syncState();
    });

    filterModifiedBtn?.addEventListener("click", () => {
      onlyModified = !onlyModified;
      filterModifiedBtn.setAttribute("aria-pressed", String(onlyModified));
      syncGroupsAndVisibility();
    });

    toggleCommandsBtn?.addEventListener("click", () => {
      allExpanded = !allExpanded;
      toggleCommandsBtn.setAttribute("aria-pressed", String(allExpanded));
      toggleCommandsBtn.textContent = allExpanded ? copy.collapseAll : copy.expandAll;
      for (const details of root.querySelectorAll(".item-details")) {
        details.open = allExpanded;
      }
      refreshSticky();
    });

    moveToastJump?.addEventListener("click", () => {
      if (!lastMovedRow) return;
      lastMovedRow.scrollIntoView({ behavior: "smooth", block: "center" });
      lastMovedRow.classList.remove("is-just-moved");
      void lastMovedRow.offsetWidth;
      lastMovedRow.classList.add("is-just-moved");
      if (moveToast) moveToast.hidden = true;
    });

    copyReceiptBtn?.addEventListener("click", () => {
      const text = feedbackReceiptCode?.textContent || "";
      if (text) void copyText(text, copyReceiptBtn);
    });

    barCopyReceiptBtn?.addEventListener("click", () => {
      const text = barReceiptCode?.textContent || "";
      if (text) void copyText(text, barCopyReceiptBtn);
    });

    primaryBtn?.addEventListener("click", () => {
      void submitDecision();
    });
  };

  const connectLiveUpdates = () => {
    if (!isLive || typeof EventSource === "undefined") return;
    const events = new EventSource("/events");
    events.onmessage = (event) => {
      try {
        const update = JSON.parse(event.data);
        if (liveIndicator) {
          liveIndicator.textContent = update.error ? copy.liveError : copy.liveConnected;
          liveIndicator.classList.toggle("is-warn", Boolean(update.error));
          liveIndicator.classList.remove("is-offline");
        }
        if (update.planHash && update.planHash !== planHash) {
          location.reload();
        }
      } catch {}
    };
    events.onerror = () => {
      if (liveIndicator) {
        liveIndicator.textContent = copy.liveDisconnected;
        liveIndicator.classList.add("is-warn");
      }
    };
  };

  bindRowEvents();
  bindToolbarEvents();
  syncState();
  connectLiveUpdates();
})();
