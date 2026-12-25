(() => {
  const root = document.querySelector("[data-cleanup-app]");
  const i18nEl = document.getElementById("cleanup-i18n");
  if (!root || !i18nEl) return;

  const isLive = root.dataset.live === "true";
  const planHash = root.dataset.planHash || "";
  const revision = Number(root.dataset.revision || "1");
  const copy = JSON.parse(i18nEl.textContent);

  const rows = Array.from(root.querySelectorAll(".cleanup-item"));
  const sections = Array.from(root.querySelectorAll(".action-group"));
  const sectionByGroup = new Map(sections.map((section) => [section.dataset.actionGroup, section]));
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

  const resolveDisplayGroup = (row, selectedAction) =>
    selectedAction === row.dataset.defaultAction && row.dataset.defaultGroup
      ? row.dataset.defaultGroup
      : selectedAction;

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
        action: copy.actions[targetAction] || targetAction,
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

  const showMoveToast = (row, targetGroupId) => {
    if (!moveToast || !moveToastText) return;
    const targetSection = sectionByGroup.get(targetGroupId);
    const groupTitle = targetSection?.querySelector("h2")?.textContent || copy.actions[targetGroupId] || targetGroupId;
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
      displayGroup: resolveDisplayGroup(row, selectedAction),
      actionChanged,
      comment,
      modified: actionChanged || comment.length > 0,
    };
  };

  const updateCounts = (states) => {
    const counts = { archive: 0, archive_session: 0, delete: 0, keep: 0, transition: 0, manual_sessions: 0 };
    for (const state of states) {
      if (Object.hasOwn(counts, state.displayGroup)) counts[state.displayGroup] += 1;
    }
    for (const [groupId, value] of Object.entries(counts)) {
      const target = root.querySelector(`[data-stat-count="${groupId}"]`);
      if (target) target.textContent = String(value);
    }
  };

  const syncGroupsAndVisibility = () => {
    let visibleItems = 0;
    let visibleGroupIndex = 0;

    for (const section of sections) {
      let sectionVisible = 0;
      for (const row of section.querySelectorAll(".cleanup-item")) {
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
      if (caption) caption.textContent = copy.actions[state.selectedAction] || state.selectedAction;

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

    const targetGroupId = resolveDisplayGroup(row, targetAction);
    const targetList = sectionByGroup.get(targetGroupId)?.querySelector(".item-list");
    if (targetList && row.parentElement !== targetList) {
      targetList.appendChild(row);
      row.classList.remove("is-just-moved");
      void row.offsetWidth;
      row.classList.add("is-just-moved");
      if (notify) showMoveToast(row, targetGroupId);
    }
    syncState();
  };

  // Replace the bottom approve button in place with the copyable receipt bar when no waiter is connected.
  const replaceDecisionBarWithReceipt = (title, receipt) => {
    decisionBarDefault.hidden = true;
    decisionBarReceipt.hidden = false;
    decisionBar.classList.add("is-timeout-receipt");
    barReceiptTitle.textContent = title;
    barReceiptCode.textContent = receipt;
    if (feedbackBanner) feedbackBanner.hidden = true;
  };

  const showFeedback = ({ tone = "info", title }) => {
    if (!feedbackBanner || !feedbackTitle) return;
    feedbackBanner.hidden = false;
    feedbackBanner.classList.toggle("is-warn", tone === "warn");
    feedbackBanner.classList.toggle("is-error", tone === "error");
    feedbackTitle.textContent = title;
    feedbackBanner.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
  };

  const copyText = async (text, button) => {
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch {}
    if (!ok) {
      try {
        const target = document.createElement("textarea");
        target.value = text;
        target.style.position = "fixed";
        target.style.opacity = "0";
        document.body.appendChild(target);
        target.select();
        ok = Boolean(document.execCommand?.("copy"));
        document.body.removeChild(target);
      } catch {}
    }
    if (ok) {
      const prev = button.textContent;
      button.textContent = copy.copied;
      setTimeout(() => {
        button.textContent = prev;
      }, 1500);
    }
  };

  const setFormLocked = (locked) => {
    submitted = locked;
    clearArmed();
    if (primaryBtn) primaryBtn.disabled = locked;
    if (resetBtn) resetBtn.hidden = locked || !syncState().isDirty;
    for (const control of root.querySelectorAll(".action-icon-btn, .item-note-input, #global-comment-input")) {
      control.disabled = locked;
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
      const result = await response.json();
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
      if (armed && !event.target?.closest?.(".action-btn-group")) clearArmed();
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
        const targetList = sectionByGroup.get(defaultGroup)?.querySelector(".item-list");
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
      lastMovedRow.scrollIntoView?.({ behavior: "smooth", block: "center" });
      lastMovedRow.classList.remove("is-just-moved");
      void lastMovedRow.offsetWidth;
      lastMovedRow.classList.add("is-just-moved");
      if (moveToast) moveToast.hidden = true;
    });

    barCopyReceiptBtn?.addEventListener("click", () => {
      const text = barReceiptCode?.textContent || "";
      if (text) void copyText(text, barCopyReceiptBtn);
    });

    primaryBtn?.addEventListener("click", () => {
      void submitDecision();
    });
  };

  bindRowEvents();
  bindToolbarEvents();
  syncState();
})();
