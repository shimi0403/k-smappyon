(function () {
  const namespace = globalThis.UnipaExt || {};
  const { el, button } = namespace.utils;
  const domSelectors = namespace.selectors?.DOM || {};
  let activeTab = "overview";
  let pendingFocusTab = null;
  let questionnaireFilter = "pending";
  let questionnaireSort = "due";
  let tasksUrgentOnly = false;
  let lastState = null;
  let lastTarget = null;
  let directNavigationLockedUntil = 0;
  let activeOfficialExtTab = null;
  let officialLessonBulletinQuery = "";
  let officialSubmittedQuery = "";
  let dashboardSubmittedQuery = "";

  function actionGroup(...nodes) {
    const group = el("div", "unipa-action-group");
    nodes.filter(Boolean).forEach((node) => group.append(node));
    return group;
  }

  function createSvgPaths(paths) {
    return namespace.utils?.createSvgIcon?.(paths, { size: 14, strokeWidth: 2 })
      || el("span", "unipa-trash-fallback", paths.length <= 2 ? "↺" : "×");
  }

  function createTrashButton(titleText, onClick, { restore = false } = {}) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.dataset.unipaExtension = "trash-btn";
    btn.className = `unipa-trash-btn${restore ? " is-restore" : ""}`;
    btn.title = restore ? "元に戻す" : "非表示にする";
    btn.setAttribute("aria-label", `${titleText ? `${titleText} を` : ""}${restore ? "再表示する" : "非表示にする"}`);
    btn.appendChild(createSvgPaths(restore
      ? ["M3 12a9 9 0 1 0 3-6.7L3 8", "M3 3v5h5"]
      : ["M3 6h18", "M8 6V4h8v2", "M19 6l-1 14H6L5 6", "M10 11v6", "M14 11v6"]));
    btn.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const targetItem = btn._unipaItemData;
      onClick(targetItem, event);
    });
    return btn;
  }

  function resolveItemScope(item, state) {
    if (!item || item.lessonName) return item;
    const mapped = state?.courseMap?.[item.id] || (!item.studentTargeted && item.category ? item.category : "");
    return mapped ? { ...item, lessonName: mapped } : item;
  }

  function isHidden(item, state) {
    if (!item || !state?.hiddenItems) return false;
    return Boolean(
      namespace.dataProcessor?.isHiddenItem?.(item, state.hiddenItems) ||
      namespace.dataProcessor?.isHiddenItem?.(resolveItemScope(item, state), state.hiddenItems)
    );
  }

  function isTaskCompleted(item, state) {
    return Boolean(namespace.dataProcessor?.isCompletedItem?.(item, state?.submittedCache, state?.questionnaires));
  }

  function normalizeHiddenRecord(item, kindHint = "") {
    if (!item?.title) return null;
    const rawType = String(item.type || kindHint || "掲示");
    const type = /アンケ/.test(rawType)
      ? "アンケート"
      : /テスト/.test(rawType)
        ? "テスト"
        : /課題/.test(rawType)
          ? "課題"
          : rawType;
    const key = item.key || namespace.dataProcessor?.makeHiddenKey?.({ ...item, type }) || "";
    if (!key) return null;
    return {
      key,
      type,
      title: String(item.title || "").slice(0, 140),
      lessonName: String(item.lessonName || item.from || item.category || "").slice(0, 80),
      ...(item.from ? { from: String(item.from).slice(0, 80) } : {}),
      ...(item.rawLessonName ? { rawLessonName: String(item.rawLessonName).slice(0, 80) } : {}),
      date: String(item.date || "").slice(0, 60),
      source: String(item.source || "").slice(0, 32),
      hiddenAt: item.hiddenAt || new Date().toISOString()
    };
  }

  function hiddenEntries(state) {
    return Object.values(state?.hiddenItems || {})
      .filter((entry) => entry && entry.title)
      .sort((a, b) => String(b.hiddenAt || "").localeCompare(String(a.hiddenAt || "")));
  }

  const HIDDEN_UNDO_TOAST_ID = "unipa-hidden-undo-toast";
  let hiddenUndoTimer = null;
  let hiddenMutationChain = Promise.resolve();
  let hiddenMutationSeq = 0;

  function dismissHiddenUndoToast() {
    clearTimeout(hiddenUndoTimer);
    hiddenUndoTimer = null;
    document.getElementById(HIDDEN_UNDO_TOAST_ID)?.remove();
  }

  function showHiddenUndoToast(record) {
    if (!record || typeof document?.body?.append !== "function") return;
    dismissHiddenUndoToast();
    const toast = el("div", "unipa-hidden-undo-toast");
    toast.id = HIDDEN_UNDO_TOAST_ID;
    toast.dataset.unipaExtension = "true";
    toast.setAttribute("role", "status");
    toast.setAttribute("aria-live", "polite");
    const rawName = String(record.title || "").replace(/[\s\u3000]+/g, " ").trim();
    const shortName = rawName.length > 36 ? `${rawName.slice(0, 36)}…` : rawName;
    const labelText = shortName ? `「${shortName}」を削除しました` : "削除しました";
    const msg = el("span", "unipa-hidden-undo-toast__text", labelText);
    if (rawName) msg.title = rawName;
    const undoBtn = button("取り消し", "unipa-hidden-undo-toast__undo", (event) => {
      event.preventDefault();
      event.stopPropagation();
      dismissHiddenUndoToast();
      toggleHiddenItem(lastState, record, false);
    });
    undoBtn.dataset.unipaUndoHidden = "true";
    toast.append(msg, undoBtn);
    toast.addEventListener("mouseenter", () => { clearTimeout(hiddenUndoTimer); });
    toast.addEventListener("mouseleave", () => {
      clearTimeout(hiddenUndoTimer);
      hiddenUndoTimer = setTimeout(dismissHiddenUndoToast, 3200);
    });
    document.body.append(toast);
    hiddenUndoTimer = setTimeout(dismissHiddenUndoToast, 5500);
  }

  function toggleHiddenItem(state, item, hidden = true) {
    const key = namespace.constants.storageKeys.hiddenPortalItems;
    const record = normalizeHiddenRecord(item);
    if (!record && !(hidden === false && item?.key)) return Promise.resolve();
    const run = async () => {
      hiddenMutationSeq += 1;
      const result = await namespace.storage.read(key);
      const map = { ...(result[key] || {}) };
      if (hidden) {
        map[record.key] = record;
      } else {
        const dp = namespace.dataProcessor;
        const targetItem = record ? { ...item, ...record } : item;
        if (dp?.isHiddenItem) {
          Object.keys(map).forEach((k) => {
            if (dp.isHiddenItem(targetItem, { [k]: map[k] })) delete map[k];
          });
        }
        if (record?.key) delete map[record.key];
        if (item?.key) delete map[item.key];
        if (item?.id) delete map[item.id];
      }
      await namespace.storage.write({ [key]: map });
      hiddenMutationSeq += 1;
      const nextState = { ...(lastState || state || {}), hiddenItems: map };
      syncPortalVisuals(nextState);
      if (hidden) showHiddenUndoToast(record);
      else dismissHiddenUndoToast();
      const itemName = String(record?.title || item?.title || "").trim();
      announceNavigation(
        hidden
          ? (itemName ? `「${itemName}」を削除しました` : "削除しました")
          : (itemName ? `「${itemName}」の削除を取り消しました` : "削除を取り消しました"),
        "info"
      );
    };
    hiddenMutationChain = hiddenMutationChain.catch(() => {}).then(run);
    return hiddenMutationChain;
  }

  function makeCardClickable(card, open) {
    if (typeof open !== "function") return card;
    card.tabIndex = 0;
    card.setAttribute("role", "button");
    card.addEventListener("click", (event) => {
      if (!event.target.closest("button")) open();
    });
    card.addEventListener("keydown", (event) => {
      if (event.target.closest("button, a, input, select, textarea")) return;
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        open();
      }
    });
    return card;
  }

  function getLiveRegion(panel = document.getElementById(namespace.constants.PANEL_ID)) {
    if (!panel) return null;
    let status = panel.querySelector(".unipa-navigation-status");
    if (!status) {
      status = el("div", "unipa-navigation-status is-sr-only");
      status.setAttribute("role", "status");
      status.setAttribute("aria-live", "polite");
      status.setAttribute("aria-atomic", "true");
      panel.prepend(status);
    }
    return status;
  }

  function announceNavigation(message, tone = "info", options = {}) {
    const status = getLiveRegion();
    if (!status) return;
    clearTimeout(status._hideTimer);
    status.textContent = message;
    if (options.silent) {
      status.className = "unipa-navigation-status is-sr-only";
      return;
    }
    status.className = `unipa-navigation-status is-${tone}`;
    status._hideTimer = setTimeout(() => {
      if (status.isConnected) {
        status.className = "unipa-navigation-status is-sr-only";
        status.textContent = "";
      }
    }, 4200);
  }

  async function navigateRoute(route, trigger) {
    if (trigger?.dataset.unipaNavigating === "true") return false;
    const originalText = trigger?.textContent || "";
    if (trigger) {
      trigger.dataset.unipaNavigating = "true";
      trigger.disabled = true;
      trigger.textContent = "移動中…";
    }
    const result = await namespace.pageContext?.activateRoute?.(route);
    if (!result?.ok) {
      const message = result?.reason === "navigation-in-progress"
        ? "画面を移動中です。連続操作せず、そのままお待ちください。"
        : "公式メニューが見つかりません。ページを再読み込みしてから再度お試しください。";
      announceNavigation(message, result?.reason === "navigation-in-progress" ? "info" : "error");
      if (trigger) {
        trigger.disabled = false;
        trigger.textContent = originalText;
        delete trigger.dataset.unipaNavigating;
      }
      return false;
    }
    announceNavigation(`${result.label || namespace.pageContext?.ROUTES?.[route]?.label || "画面"}へ移動します。`, "success");
    setTimeout(() => {
      if (trigger?.isConnected) {
        trigger.disabled = false;
        trigger.textContent = originalText;
        delete trigger.dataset.unipaNavigating;
      }
    }, 1800);
    return true;
  }

  const TEASER_ID = "unipa-dashboard-pro-teaser";
  const isDashboardPreview = (state) => Boolean(state?.dashboardProPreview);

  function notifyPreviewOnly() {
    announceNavigation("Pro プレビュー表示中です。カード直行・課題検索・出力・常時表示は Pro 認証で利用できます。", "info");
  }

  function guardPreviewAction(state, fn) {
    return (...args) => {
      if (isDashboardPreview(state)) {
        notifyPreviewOnly();
        return;
      }
      return fn(...args);
    };
  }

  function routeButton(text, className, route, ariaLabel, state) {
    const node = button(text, className, (event) => {
      if (isDashboardPreview(state)) {
        notifyPreviewOnly();
        return;
      }
      navigateRoute(route, event.currentTarget);
    });
    if (ariaLabel) node.setAttribute("aria-label", ariaLabel);
    return node;
  }

  // 資料一括DLの科目選択ダイアログは廃止。一覧ページ内ボタン方式へ移行した。


  function activateOfficialElement(element) {
    const now = Date.now();
    if (now < directNavigationLockedUntil) {
      announceNavigation("画面を移動中です。連続操作せず、そのままお待ちください。", "info");
      return false;
    }
    if (!element?.isConnected) return false;
    directNavigationLockedUntil = now + 2000;
    element.click();
    return true;
  }

  function getStatusClass(item) {
    const due = namespace.dateUtils.extractDueDate(item.date);
    if (!due) return "neutral";
    const diff = due.getTime() - Date.now();
    if (diff < 0 || diff <= 86400000) return "danger";
    if (diff <= 3 * 86400000) return "warning";
    return "info";
  }

  function createEmpty(title, detail) {
    const box = el("div", "unipa-empty");
    box.append(el("strong", "", title), el("p", "", detail));
    return box;
  }

  function isUrgentTask(item) {
    const due = namespace.dateUtils?.extractDueDate?.(item?.date);
    if (!due) return false;
    const diff = due.getTime() - Date.now();
    return diff <= 2 * 86400000;
  }

  function createTaskCard(item, state, options = {}) {
    const completed = Boolean(options.submitted || isTaskCompleted(item, state));
    const tone = completed ? "success" : getStatusClass(item);
    const card = el("article", `unipa-task-card tone-${tone}${completed ? " is-completed" : ""}`);
    card.dataset.deadlineId = item.id;
    const top = el("div", "unipa-task-card__top");
    const lead = el("div", "unipa-task-card__lead");
    lead.append(createTrashButton(item.title, guardPreviewAction(state, () => toggleHiddenItem(state, item, true))));
    const badges = el("div", "unipa-badges");
    badges.append(el("span", "unipa-badge", item.type || "課題"));
    if (completed) {
      badges.append(el("span", "unipa-badge is-success", item.type === "アンケート" ? "回答済み" : "提出済み"));
    } else {
      badges.append(el("span", `unipa-badge is-${tone}`, namespace.dateUtils.formatRelative(item.date)));
    }
    lead.append(badges);
    top.append(lead);

    const title = el("h4", "unipa-task-card__title", item.title);
    const meta = el("div", "unipa-task-card__meta");
    if (item.lessonName) meta.append(el("span", "", item.lessonName));
    if (item.date) meta.append(el("span", "", item.date));
    card.append(top, title, meta);
    if (state.settings?.courseColorCodingEnabled !== false && item.lessonName) {
      namespace.courseColors?.applyCourseColor(card, item.lessonName);
    }

    if (options.submitted) {
      card.append(button("未提出に戻す", "unipa-text-button", guardPreviewAction(state, async () => {
        await namespace.submissionHandler.setSubmitted(item, false);
        namespace.deadlineDashboard.rescan();
      })));
      // 提出済みアイテムはキャッシュ由来で公式要素を持たないため、共通遷移経路へ委譲する。
      makeCardClickable(card, guardPreviewAction(state, () => openTaskItem(item)));
    } else {
      makeCardClickable(card, guardPreviewAction(state, () => openTaskItem(item)));
    }
    card.setAttribute("aria-label", `${item.lessonName ? `${item.lessonName}の` : ""}${item.type || "課題"} ${item.title}${item.date ? ` (${item.date})` : ""}`);
    return card;
  }

  function createQuestionnaireCard(item, state) {
    const labels = { answered: "回答済み", unanswered: "未回答", in_progress: "回答中", closed: "受付終了", unknown: "状態不明" };
    const completed = item.status === "answered" || isTaskCompleted(item, state);
    const effectiveStatus = completed ? "answered" : item.status;
    const tone = effectiveStatus === "unanswered" ? "warning" : effectiveStatus === "in_progress" ? "info" : effectiveStatus === "answered" ? "success" : "neutral";
    const card = el("article", `unipa-row-card tone-${tone}${completed ? " is-completed" : ""}`);
    const body = el("div", "unipa-row-card__body");
    const statusLabel = labels[effectiveStatus] || labels.unknown;
    const courseName = item.lessonName || state.courseMap?.[item.id] || (!item.studentTargeted && item.category ? item.category : "");
    const itemMeta = courseName && !item.lessonName ? { ...item, lessonName: courseName } : item;
    const trashBtn = createTrashButton(item.title, guardPreviewAction(state, () => toggleHiddenItem(state, itemMeta, true)));
    body.append(el("h4", "", item.title));
    if (courseName) body.append(el("p", "unipa-row-card__course", courseName));
    if (item.date) body.append(el("p", "", item.date));
    const actions = actionGroup(
      el("span", `unipa-status is-${tone}`, statusLabel)
    );
    card.append(trashBtn, body, actions);
    if (state.settings?.courseColorCodingEnabled !== false && courseName && !item.studentTargeted) {
      namespace.courseColors?.applyCourseColor(card, courseName);
    }

    card.setAttribute("aria-label", `${courseName ? `${courseName}の` : ""}${item.title} (${statusLabel}${item.date ? `・${item.date}` : ""})`);
    makeCardClickable(card, guardPreviewAction(state, () => openQuestionnaireItem(item)));
    return card;
  }

  function createTestCard(item, state) {
    const tone = getStatusClass(item);
    const card = el("article", `unipa-row-card is-test-card tone-${tone}`);
    card.dataset.testId = item.id;
    const trashBtn = createTrashButton(item.title, guardPreviewAction(state, () => toggleHiddenItem(state, item, true)));
    trashBtn._unipaItemData = item;
    const body = el("div", "unipa-row-card__body");
    body.append(el("h4", "", item.title));
    if (item.lessonName) body.append(el("p", "unipa-row-card__course", item.lessonName));
    if (item.date) body.append(el("p", "", item.date));
    const statusLabel = item.statusText || "未受験";
    const actions = actionGroup(
      el("span", "unipa-badge", "テスト"),
      el("span", `unipa-status is-${tone}`, statusLabel)
    );
    card.append(trashBtn, body, actions);
    if (state.settings?.courseColorCodingEnabled !== false && item.lessonName) {
      namespace.courseColors?.applyCourseColor(card, item.lessonName);
    }
    card.setAttribute("aria-label", `${item.lessonName ? `${item.lessonName}の` : ""}テスト ${item.title} (${statusLabel}${item.date ? `・${item.date}` : ""})`);
    makeCardClickable(card, guardPreviewAction(state, () => openTaskItem(item)));
    return card;
  }

  function attendanceMinimumRate(settings) {
    const fallback = Number(namespace.constants?.defaults?.attendanceMinimumRate) || 67;
    return Math.min(100, Math.max(1, Number(settings?.attendanceMinimumRate) || fallback));
  }

  function attendanceProjection(item, state) {
    if (!item.managed || !Number.isFinite(item.rateValue)) return null;
    const threshold = attendanceMinimumRate(state.settings) / 100;
    const past = Number(item.pastSessions) || 0;
    const observedTotal = Number(item.totalSessions) || 0;
    const total = Math.max(observedTotal, Number(state.settings?.defaultClassSessions) || 15, past);
    const present = Number.isFinite(item.presentSessions) ? item.presentSessions : Math.round((item.rateValue / 100) * past);
    const remaining = Math.max(0, total - past);
    const allowed = Math.floor(present + remaining - threshold * total + 1e-9);
    const bestFinalRateValue = total > 0 ? ((present + remaining) / total) * 100 : item.rateValue;
    const bestFinalRate = Math.round(bestFinalRateValue);
    if (bestFinalRateValue < threshold * 100) return { tone: "danger", label: "基準回復が困難", detail: `すべて出席しても推定${bestFinalRate}%` };
    return {
      tone: allowed <= 0 ? "warning" : "success",
      label: allowed <= 0 ? "これ以上欠席不可" : `あと${allowed}回欠席可`,
      detail: `基準${Math.round(threshold * 100)}%・全${total}回想定`
    };
  }

  function createAttendanceCard(item, state) {
    const threshold = attendanceMinimumRate(state.settings);
    const risky = item.managed && item.rateValue !== null && item.rateValue < threshold;
    const projection = attendanceProjection(item, state);
    const card = el("article", `unipa-row-card tone-${risky ? "danger" : "success"}`);
    const body = el("div", "unipa-row-card__body");
    body.append(el("h4", "", item.title));
    const cancelled = Number(item.cancelledSessions) || 0;
    body.append(el("p", "", [item.period, item.instructor, cancelled > 0 ? `休${cancelled}回` : "", projection?.detail].filter(Boolean).join("／")));
    const status = el("div", "unipa-attendance-status");
    status.append(el("span", `unipa-status is-${risky ? "danger" : "success"}`, item.rateText || "未管理"));
    if (projection) status.append(el("span", `unipa-status is-${projection.tone}`, projection.label));
    card.append(body, status);
    if (state.settings?.courseColorCodingEnabled !== false && item.title) {
      namespace.courseColors?.applyCourseColor(card, item.title);
    }
    return card;
  }

  function sectionHeader(title, action) {
    const header = el("div", "unipa-section-heading");
    header.append(el("h3", "", title));
    if (action) header.append(action);
    return header;
  }

  const accordionOpenState = new Map();

  function accordionSection(title, content, options = {}) {
    const toneClass = options.tone ? ` is-${options.tone}` : (options.alert ? " is-alert" : "");
    const details = el("details", `unipa-dashboard-section unipa-accordion-section${options.full ? " is-full" : ""}${toneClass}`);
    const stateKey = options.stateKey || title;
    const savedOpen = accordionOpenState.has(stateKey) ? accordionOpenState.get(stateKey) : (options.open !== false);
    details.open = savedOpen;
    details.addEventListener?.("toggle", () => {
      accordionOpenState.set(stateKey, details.open);
    });
    const summary = el("summary", "unipa-accordion-summary");
    const titleWrap = el("span", "unipa-accordion-title", title);
    if (options.count !== undefined) titleWrap.append(el("span", "unipa-accordion-count", String(options.count)));
    summary.append(titleWrap);
    if (options.action) {
      const actionWrap = el("span", "unipa-accordion-inline-action");
      options.action.addEventListener?.("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
      });
      actionWrap.append(options.action);
      summary.append(actionWrap);
    }
    summary.append(el("span", "unipa-accordion-chevron"));
    details.append(summary);
    const body = el("div", "unipa-accordion-body");
    body.append(content);
    details.append(body);
    return details;
  }

  function cleanQuestionnaires(state) {
    const rawList = state?.questionnaires || [];
    const dedupe = namespace.dataProcessor?.deduplicateQuestionnaires;
    return dedupe ? dedupe(rawList, state?.courseMap || {}) : rawList;
  }

  function visibleTasks(state) {
    return (state?.deadlines || []).filter((item) =>
      item?.status !== "upcoming" &&
      !namespace.dataProcessor?.isPreOpenTask?.(item) &&
      !namespace.dataProcessor?.isExpired?.(item) &&
      !isHidden(item, state) &&
      !isTaskCompleted(item, state));
  }

  function visiblePendingQuestionnaires(state) {
    return cleanQuestionnaires(state).filter((item) =>
      ["unanswered", "in_progress"].includes(item.status) && !isTaskCompleted(item, state) && !isHidden(item, state));
  }

  function visibleTests(state) {
    return (state?.tests || []).filter((item) =>
      item?.type === "テスト" &&
      item?.source === "profile-test" &&
      item.status === "unsubmitted" &&
      !/テスト完了|結果公開中|採点済|受験済|提出済|実施済|受付終了/.test(String(item.statusText || "")) &&
      !namespace.dataProcessor?.isExpired?.(item) &&
      !isHidden(item, state)
    );
  }

  function visibleLessonBulletins(state) {
    return (state?.lessonBulletins || []).filter((item) => item && item.title && !isHidden(item, state));
  }

  function filterLessonBulletins(items, rawQuery) {
    const query = normalizeSubmittedSearch(rawQuery);
    if (!query) return items || [];
    const terms = query.split(" ").filter(Boolean);
    return (items || []).filter((item) => {
      const haystack = [
        item.title,
        item.lessonName,
        item.from,
        item.category,
        item.date,
        item.signText,
        item.type
      ].filter(Boolean).join(" ").normalize("NFKC").toLowerCase();
      return terms.every((term) => haystack.includes(term));
    });
  }

  function findOfficialBulletinLinkInDom(item) {
    if (!item?.title) return null;
    const norm = namespace.utils.normalizeKey;
    const targetTitle = norm(item.title);
    const targetLesson = norm(item.lessonName);
    if (!targetTitle) return null;

    const keijiPartSel = domSelectors.lessonKeijiScanItem || domSelectors.lessonKeijiItem || ".lessonKeijiArea p, .lessonKeijiArea li";
    const rowSel = [
      ...keijiPartSel.split(",").map((p) => p.trim()).filter(Boolean).flatMap((part) => [
        `${domSelectors.portalLessonList || "#portalLessonList"} ${part}`,
        `${domSelectors.portalSchedule2 || "#portalSchedule2"} ${part}`
      ]),
      domSelectors.portalListItem || "#portalSupport li.ui-datalist-item"
    ].join(", ");
    const rows = Array.from(document.querySelectorAll?.(rowSel) || []).filter(
      (row) => !row.hasAttribute?.("data-unipa-extension") && !row.closest?.("[data-unipa-extension], [data-unipa-ext-panel]")
    );
    const matches = [];
    rows.forEach((row) => {
      const links = Array.from(row.querySelectorAll?.("a.textTitle, a.ui-commandlink, a") || []).filter(
        (node) => !node.closest?.("[data-unipa-extension]")
      );
      const link = links.find((node) => norm(node.textContent) === targetTitle);
      if (!link) return;
      const card = row.closest?.(domSelectors.lessonArea || ".lessonArea");
      const rowLesson = norm(
        card?.querySelector?.(domSelectors.lessonTitle || ".lessonTitle")?.textContent
        || row.querySelector?.(domSelectors.textFrom || ".textFrom")?.textContent
        || ""
      );
      const exactLesson = Boolean(targetLesson && rowLesson && (rowLesson.includes(targetLesson) || targetLesson.includes(rowLesson)));
      matches.push({ link, exactLesson });
    });
    const exact = matches.find((m) => m.exactLesson);
    return (exact || matches[0])?.link || null;
  }

  function openLessonBulletinItem(item) {
    const domLink = findOfficialBulletinLinkInDom(item);
    if (domLink) {
      activateOfficialElement(domLink);
      return;
    }
    navigateRoute("bulletin");
  }

  function submittedAssignmentItems(state) {
    const raw = Object.values(state?.submittedCache || {}).filter((item) =>
      item && item.title && !/アンケ|テスト/.test(String(item.type || ""))
    );
    return raw.sort((a, b) => String(b.submittedAt || "").localeCompare(String(a.submittedAt || "")));
  }

  function allSubmittedItems(state) {
    return Object.values(state?.submittedCache || {})
      .filter((item) => item && item.title)
      .sort((a, b) => String(b.submittedAt || "").localeCompare(String(a.submittedAt || "")));
  }

  function normalizeSubmittedSearch(raw) {
    return String(raw || "").normalize("NFKC").replace(/[\s\u3000]+/g, " ").trim().toLowerCase();
  }

  function findDetailForSubmittedItem(item, assignmentDetails) {
    if (!item || !assignmentDetails || typeof assignmentDetails !== "object") return null;
    if (item.id && assignmentDetails[item.id]) return assignmentDetails[item.id];
    const cacheMatches = namespace.dataProcessor?.cacheMatches;
    if (!cacheMatches) return null;
    return Object.values(assignmentDetails).find((detail) => detail && cacheMatches(item, detail)) || null;
  }

  function filterSubmittedEntries(items, rawQuery, assignmentDetails) {
    const query = normalizeSubmittedSearch(rawQuery);
    if (!query) return items || [];
    const terms = query.split(" ").filter(Boolean);
    return (items || []).filter((item) => {
      const detail = findDetailForSubmittedItem(item, assignmentDetails);
      const haystack = [
        item.title,
        item.lessonName,
        item.date,
        item.submittedAt,
        item.type,
        detail?.group,
        detail?.detail,
        Array.isArray(detail?.attachmentNames) ? detail.attachmentNames.join(" ") : ""
      ].filter(Boolean).join(" ").normalize("NFKC").toLowerCase();
      return terms.every((term) => haystack.includes(term));
    });
  }

  function createSubmittedSearchBar({ id, value, totalCount, filteredCount, placeholder, onInput }) {
    const bar = el("div", "unipa-submitted-search");
    bar.dataset.unipaExtension = "submitted-search";
    const input = document.createElement("input");
    input.type = "search";
    input.id = id;
    input.className = "unipa-submitted-search__input";
    input.value = String(value || "");
    input.placeholder = placeholder || "提出済み課題を検索（課題名・科目・本文）";
    input.setAttribute("aria-label", placeholder || "提出済み課題を検索");
    const count = el("span", "unipa-submitted-search__count", `${filteredCount}/${totalCount}件`);
    const clearBtn = button("クリア", "unipa-submitted-search__clear", () => {
      input.value = "";
      onInput("", count, clearBtn);
      input.focus();
    });
    clearBtn.hidden = !String(value || "").trim();
    input.addEventListener("input", () => {
      const q = input.value;
      clearBtn.hidden = !String(q || "").trim();
      onInput(q, count, clearBtn);
    });
    bar.append(input, count, clearBtn);
    return { bar, input, count, clearBtn };
  }

  function isQuestionnaireSurveyed(state) {
    return Boolean(state?.questionnaireFetchedAt) || cleanQuestionnaires(state).length > 0;
  }

  function createQuestionnaireEmpty(state, detailWhenUnsurveyed) {
    return isQuestionnaireSurveyed(state)
      ? createEmpty("すべて回答済み", "未回答のアンケートはありません。")
      : createEmpty("巡回していません", detailWhenUnsurveyed);
  }

  function renderOverview(state) {
    const wrap = el("div", "unipa-dashboard-grid");
    const tasks = visibleTasks(state);
    const unanswered = visiblePendingQuestionnaires(state);
    const tests = visibleTests(state);
    const threshold = attendanceMinimumRate(state.settings);
    const attendanceRisks = state.attendance.filter((item) => item.managed && item.rateValue !== null && item.rateValue < threshold);

    if (state.settings?.dashboardShowTasks !== false) {
      const taskList = el("div", "unipa-card-list");
      tasks.slice(0, 4).forEach((item) => taskList.append(createTaskCard(item, state)));
      wrap.append(accordionSection("未提出課題", tasks.length ? taskList : createEmpty("未提出課題はありません", "期限切れ・提出済みの課題は自動的に除外されます。"), {
        count: tasks.length,
        tone: tasks.length ? "info" : "neutral",
        action: button("すべて表示", "unipa-text-button", () => switchTab("tasks"))
      }));
    }

    if (state.settings?.dashboardShowQuestionnaires !== false) {
      const qList = el("div", "unipa-card-list compact");
      unanswered.slice(0, 4).forEach((item) => qList.append(createQuestionnaireCard(item, state)));
      wrap.append(accordionSection("未回答アンケート", unanswered.length ? qList : createQuestionnaireEmpty(state, "「課題検索」またはアンケート一覧を開くと確認できます。"), {
        count: unanswered.length,
        tone: unanswered.length ? "warning" : "neutral",
        action: routeButton("一覧を開く", "unipa-text-button", "questionnaires", "", state)
      }));
    }

    if (state.settings?.dashboardShowTests !== false && tests.length) {
      const tList = el("div", "unipa-card-list compact");
      tests.slice(0, 4).forEach((item) => tList.append(createTestCard(item, state)));
      wrap.append(accordionSection("未受験テスト", tList, {
        count: tests.length,
        tone: "info",
        action: button("すべて表示", "unipa-text-button", () => switchTab("tests"))
      }));
    }

    if (state.settings?.dashboardShowAttendance === true) {
      const riskList = el("div", "unipa-card-list compact");
      attendanceRisks.slice(0, 4).forEach((item) => riskList.append(createAttendanceCard(item, state)));
      wrap.append(accordionSection("出席率の注意", attendanceRisks.length ? riskList : createEmpty("注意対象はありません", "出欠状況画面を一度開くと最新値を表示します。"), {
        count: attendanceRisks.length,
        alert: attendanceRisks.length > 0,
        action: routeButton("直接確認", "unipa-text-button", "attendance", "", state)
      }));
    }

    if (!wrap.children.length) wrap.append(createEmpty("表示項目がありません", "拡張機能の設定からダッシュボード項目を有効にできます。"));
    return wrap;
  }

  function csvEscape(value) {
    let text = String(value ?? "");
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }

  function exportCsv(items, filename) {
    const rows = [["種別", "タイトル", "授業", "期限", "状態"]];
    items.forEach((item) => rows.push([item.type || "", item.title || "", item.lessonName || "", item.date || "", item.statusText || item.status || ""]));
    const csv = `\uFEFF${rows.map((row) => row.map(csvEscape).join(",")).join("\r\n")}`;
    namespace.utils.downloadBlob(filename, new Blob([csv], { type: "text/csv;charset=utf-8" }));
  }

  function exportIcs(state) {
    namespace.utils.downloadBlob("unipa-deadlines.ics", new Blob([namespace.deadlineDashboard.exportDeadlinesToIcs(visibleTasks(state))], { type: "text/calendar;charset=utf-8" }));
  }

  function questionnaireItems(state) {
    let items = cleanQuestionnaires(state).filter((item) =>
      item.status !== "answered" && !isTaskCompleted(item, state) && !isHidden(item, state));
    if (questionnaireFilter === "pending") items = items.filter((item) => ["unanswered", "in_progress"].includes(item.status));
    if (questionnaireSort === "due") {
      items.sort((left, right) => {
        const leftDate = namespace.dateUtils.extractDueDate(left.date)?.getTime() ?? Number.MAX_SAFE_INTEGER;
        const rightDate = namespace.dateUtils.extractDueDate(right.date)?.getTime() ?? Number.MAX_SAFE_INTEGER;
        return leftDate - rightDate;
      });
    }
    return items;
  }

  function questionnaireControls() {
    const controls = el("div", "unipa-filter-controls");
    controls.setAttribute("role", "group");
    controls.setAttribute("aria-label", "アンケート表示フィルタ");
    const pendingBtn = button("未回答", `unipa-filter-button${questionnaireFilter === "pending" ? " is-active" : ""}`, () => {
      questionnaireFilter = "pending";
      renderDashboard(lastState, lastTarget);
      announceNavigation("未回答のアンケートを表示しています", "info", { silent: true });
    });
    pendingBtn.setAttribute("aria-pressed", String(questionnaireFilter === "pending"));
    pendingBtn.dataset.unipaControl = "q-pending";

    const allBtn = button("すべて", `unipa-filter-button${questionnaireFilter === "all" ? " is-active" : ""}`, () => {
      questionnaireFilter = "all";
      renderDashboard(lastState, lastTarget);
      announceNavigation("すべてのアンケートを表示しています", "info", { silent: true });
    });
    allBtn.setAttribute("aria-pressed", String(questionnaireFilter === "all"));
    allBtn.dataset.unipaControl = "q-all";

    const dueBtn = button("期限順", `unipa-filter-button${questionnaireSort === "due" ? " is-active" : ""}`, () => {
      questionnaireSort = questionnaireSort === "due" ? "original" : "due";
      renderDashboard(lastState, lastTarget);
      announceNavigation(questionnaireSort === "due" ? "期限順に並び替えました" : "元の並び順に戻しました", "info", { silent: true });
    });
    dueBtn.setAttribute("aria-pressed", String(questionnaireSort === "due"));
    dueBtn.dataset.unipaControl = "q-due";

    controls.append(pendingBtn, allBtn, dueBtn);
    return controls;
  }

  function renderTabContent(state) {
    if (activeTab === "overview") return renderOverview(state);
    const section = el("section", "unipa-dashboard-section is-full");
    const list = el("div", "unipa-card-list");

    if (activeTab === "tasks") {
      const allItems = visibleTasks(state);
      const items = tasksUrgentOnly ? allItems.filter(isUrgentTask) : allItems;
      const urgentBtn = button(tasksUrgentOnly ? "すべて表示" : "今日・明日のみ", `unipa-filter-button${tasksUrgentOnly ? " is-active" : ""}`, () => {
        tasksUrgentOnly = !tasksUrgentOnly;
        renderDashboard(lastState, lastTarget);
      });
      urgentBtn.setAttribute("aria-pressed", String(tasksUrgentOnly));
      section.append(sectionHeader("未提出課題", actionGroup(urgentBtn, button("予定表に出力", "unipa-text-button", guardPreviewAction(state, () => exportIcs(state))), button("表形式で出力", "unipa-text-button", guardPreviewAction(state, () => exportCsv(items, "unipa-assignments.csv"))))));
      items.forEach((item) => list.append(createTaskCard(item, state)));
      section.append(items.length ? list : createEmpty(tasksUrgentOnly ? "今日・明日の課題はありません" : "表示できる未提出課題がありません", "期限切れ・提出済みの課題は自動的に非表示になります。"));
    } else if (activeTab === "questionnaires") {
      const items = questionnaireItems(state);
      section.append(sectionHeader("アンケート", actionGroup(questionnaireControls(), button("表形式で出力", "unipa-text-button", guardPreviewAction(state, () => exportCsv(items, "unipa-questionnaires.csv"))), routeButton("一覧を開く", "unipa-text-button", "questionnaires", "", state))));
      items.forEach((item) => list.append(createQuestionnaireCard(item, state)));
      section.append(items.length ? list : createQuestionnaireEmpty(state, "「課題検索」またはアンケート一覧を開くと最新状態を取得します。"));
    } else if (activeTab === "tests") {
      const items = visibleTests(state);
      section.append(sectionHeader("未受験テスト", actionGroup(button("表形式で出力", "unipa-text-button", guardPreviewAction(state, () => exportCsv(items, "unipa-tests.csv"))), routeButton("クラスプロファイル", "unipa-text-button", "profile", "", state))));
      items.forEach((item) => list.append(createTestCard(item, state)));
      section.append(items.length ? list : createEmpty("表示できる未受験テストはありません", "クラスプロファイルの各科目テスト画面を開くと取得します。"));
    } else if (activeTab === "attendance") {
      section.append(sectionHeader("出欠状況", routeButton("直接確認", "unipa-text-button", "attendance", "", state)));
      state.attendance.forEach((item) => list.append(createAttendanceCard(item, state)));
      section.append(state.attendance.length ? list : createEmpty("出欠情報が未取得です", "同じタブで出欠状況画面を開くとキャッシュされます。"));
    } else if (activeTab === "submitted") {
      section.append(sectionHeader("提出・回答済み"));
      const items = allSubmittedItems(state);
      const filtered = filterSubmittedEntries(items, dashboardSubmittedQuery, state.assignmentDetails);
      const resultsWrap = el("div", "unipa-submitted-results");
      const renderDashSubmittedResults = (nextFiltered, queryText) => {
        resultsWrap.textContent = "";
        if (nextFiltered.length) {
          const cards = el("div", "unipa-card-list");
          nextFiltered.forEach((item) => cards.append(createTaskCard(item, state, { submitted: true })));
          resultsWrap.append(cards);
        } else if (items.length && String(queryText || "").trim()) {
          resultsWrap.append(createEmpty("一致する履歴がありません", `「${queryText.trim()}」に一致する提出・回答済み項目はありません。`));
        } else {
          resultsWrap.append(createEmpty("完了履歴はありません", "提出完了を検出するか、課題画面で手動登録すると表示されます。"));
        }
      };
      if (items.length) {
        const { bar, input } = createSubmittedSearchBar({
          id: (domSelectors.dashboardSubmittedSearch || "#unipa-dashboard-submitted-search").replace(/^#/, ""),
          value: dashboardSubmittedQuery,
          totalCount: items.length,
          filteredCount: filtered.length,
          placeholder: "提出・回答済みを検索（課題名・科目・本文）",
          onInput: (q, countEl) => {
            dashboardSubmittedQuery = q;
            const nextFiltered = filterSubmittedEntries(items, q, state.assignmentDetails);
            countEl.textContent = `${nextFiltered.length}/${items.length}件`;
            renderDashSubmittedResults(nextFiltered, q);
          }
        });
        input.dataset.unipaControl = "dashboard-submitted-search";
        section.append(bar);
      }
      renderDashSubmittedResults(filtered, dashboardSubmittedQuery);
      section.append(resultsWrap);
    }
    return section;
  }

  function switchTab(tab, options = {}) {
    activeTab = tab;
    if (options.focusTab) pendingFocusTab = tab;
    if (lastState && lastTarget) renderDashboard(lastState, lastTarget);
    if (options.announce) announceNavigation(options.announce, "info", { silent: true });
  }

  // 公式ホームの「重要」タブへ未提出課題・未回答アンケートを追記する。
  // 「重要タブに課題・アンケートを統合」がONのときのみ。お知らせ・リンク行には触れない。
  // dashboardEnabled:false でも動作する (renderDashboardとは独立)。
  function findImportantPanel() {
    const tabsRoot = document.querySelector("#portalSupport .ui-tabs");
    if (!tabsRoot) return null;
    const anchors = Array.from(tabsRoot.querySelectorAll(".ui-tabs-nav a"));
    const anchor = anchors.find((node) => (node.textContent || "").trim() === "重要")
      || anchors.find((node) => /重要/.test(node.textContent || ""));
    if (!anchor) return null;
    try {
      const hash = new URL(anchor.href, location.href).hash;
      if (hash) {
        const panel = document.getElementById(decodeURIComponent(hash.slice(1)));
        if (panel) return panel;
      }
    } catch (_error) {}
    return null;
  }

  function findOfficialElementInDom(item) {
    if (!item?.title) return null;
    const norm = namespace.utils.normalizeKey;
    const targetTitle = norm(item.title);
    const targetLesson = norm(item.lessonName);
    if (!targetTitle) return null;

    const selectors = [
      `${namespace.selectors?.DOM?.assignmentTableRow || "[id='funcForm:gakKdiTstList_data'] tr[data-ri], [id$='gakKdiTstList_data'] tr[data-ri]"} a`,
      "[id$='testList_data'] tr[data-ri] a",
      "[id$='testStateList_data'] tr[data-ri] a",
      ".colSizeTestName a",
      ".lessonMain .textTitle",
      ".dispUpdateDeadline a",
      "[id*='dispTab_1'] .textTitle, [id*='dispTab_1'] a",
      ".enqName a",
      ".textTitle"
    ].join(", ");

    const candidates = Array.from(document.querySelectorAll(selectors)).filter(
      (node) => !node.closest("[data-unipa-extension='true']") && !node.closest("#portalSupport .dispUpdateKeiji")
    );
    const usableCandidates = candidates.filter((node) => {
      const href = String(node.getAttribute?.("href") || "").trim();
      const onclick = String(node.getAttribute?.("onclick") || "").trim();
      return Boolean(onclick || (href && href !== "#"));
    });
    const pool = usableCandidates.length ? usableCandidates : candidates;
    const exactMatch = pool.find((node) => {
      const nodeTitle = norm(node.textContent);
      if (nodeTitle !== targetTitle) return false;
      if (!targetLesson) return true;
      const lessonScope = node.closest(namespace.constants.SELECTORS.lessonMain)?.querySelector(namespace.constants.SELECTORS.lessonTitle);
      const nodeLesson = norm(lessonScope?.textContent || namespace.scanner?.getCourseContext?.() || "");
      return !nodeLesson || nodeLesson === targetLesson;
    });
    if (exactMatch) return exactMatch;

    return pool.find((node) => norm(node.textContent) === targetTitle) || null;
  }

  function isWizardRunningNow() {
    try {
      return Boolean(document.getElementById("unipa-update-wizard")) ||
        sessionStorage.getItem("unipa.update.wizard.active") === "1";
    } catch (_error) {
      return false;
    }
  }

  function resolveKnownCourse(item) {
    const resolved = resolveItemScope(item, lastState);
    const raw = String(resolved?.lessonName || "").trim();
    if (!raw || namespace.utils?.isGenericCourseLabel?.(raw)) return "";
    return raw;
  }

  function hasUsableActionElement(node) {
    if (!node?.isConnected) return false;
    if (node.closest?.("#portalSupport .ui-datalist-item")) return false;
    const href = String(node.getAttribute?.("href") || "").trim();
    const onclick = String(node.getAttribute?.("onclick") || "").trim();
    return Boolean(onclick || (href && href !== "#") || node.tagName === "BUTTON");
  }

  function openCourseItemViaDirect(item, kind, fallbackRoute) {
    if (isWizardRunningNow()) {
      announceNavigation("更新案内実行中のため移動しません。終了後に再度お試しください。", "info");
      return;
    }
    const runner = kind === "tests"
      ? namespace.updateWizard?.openTestDirect?.(item)
      : kind === "assignments"
        ? namespace.updateWizard?.openAssignmentDirect?.(item)
        : namespace.updateWizard?.openAnswerDirect?.(item);
    if (runner?.then) runner.then((ok) => { if (!ok) navigateRoute(fallbackRoute); }).catch(() => navigateRoute(fallbackRoute));
    else if (!runner) navigateRoute(fallbackRoute);
  }

  function openTaskItem(item) {
    const knownCourse = resolveKnownCourse(item);
    const scopedItem = knownCourse ? { ...item, lessonName: knownCourse } : item;
    const route = namespace.pageContext?.detectPageType?.() || "";
    const activeTarget = item.sourceElement?.isConnected ? item.sourceElement : findOfficialElementInDom(item);

    // 同一科目・回答/提出画面上の有効リンク、またはポータル時間割カード上の有効リンクを優先実行
    if (activeTarget && (route === "profile" || route === "questionnaires" || (item.source !== "profile" && hasUsableActionElement(activeTarget)))) {
      activateOfficialElement(activeTarget);
      return;
    }

    if (item.type === "アンケート") {
      if (knownCourse) {
        openCourseItemViaDirect(scopedItem, "questionnaires", "questionnaires");
        return;
      }
      openQuestionnaireItem(scopedItem);
      return;
    }
    if (item.type === "テスト") {
      openCourseItemViaDirect(scopedItem, "tests", "profile");
      return;
    }
    if (knownCourse) {
      openCourseItemViaDirect(scopedItem, "assignments", "profile");
      return;
    }
    if (activeTarget) {
      activateOfficialElement(activeTarget);
      return;
    }
    const hasProfileLink = Boolean(
      Array.from(document.querySelectorAll("#portalSchedule2 a, #portalSchedule2 button, #portalLessonList a, #portalLessonList button, #portalSupport a, #menuForm a, .menuArea a"))
        .some((a) => !a.closest("[data-unipa-extension='true']") && /クラスプロファイル/.test(`${a.textContent || ""} ${a.getAttribute?.("title") || ""}`))
    );
    if (hasProfileLink) {
      navigateRoute("profile");
      return;
    }
    announceNavigation("この画面には課題への直接リンクがありません。ホームまたはクラスプロファイルから対象の授業を開いてください。", "info");
  }

  function openQuestionnaireItem(item) {
    const knownCourse = resolveKnownCourse(item);
    const scopedItem = knownCourse ? { ...item, lessonName: knownCourse } : item;
    if (knownCourse) {
      openCourseItemViaDirect(scopedItem, "questionnaires", "questionnaires");
      return;
    }
    if (item.sourceElement?.isConnected && hasUsableActionElement(item.sourceElement)) {
      activateOfficialElement(item.sourceElement);
      return;
    }
    openCourseItemViaDirect(scopedItem, "questionnaires", "questionnaires");
  }

  function signSpecForType(rawType) {
    const value = String(rawType || "");
    if (/アンケ/.test(value)) return { signClass: "signPortal signPortalEnquete signPortalLetterSpace unipa-kind-questionnaire", signText: "アンケ" };
    if (/テスト/.test(value)) return { signClass: "signPortal signPortalTest signPortalLetterSpace unipa-kind-test", signText: "テスト" };
    if (/課題/.test(value)) return { signClass: "signPortal signPortalKadai signPortalLetterSpace unipa-kind-task", signText: "課題" };
    if (/終日/.test(value)) return { signClass: "signPortal signPortalChange signPortalLetterSpace", signText: "終日" };
    return { signClass: "signPortal signPortalKeiji signPortalLetterSpace", signText: value || "掲示" };
  }

  // 公式の掲示行と同じ見た目の行を作る。JSFの onclick は使わず拡張の遷移を使う。
  function officialExtraRow(kind, item, open, courseName = "") {
    const li = el("li", "ui-datalist-item unipa-important-extra-row");
    li.dataset.unipaExtension = "true";
    const resolvedScope = resolveKnownCourse({ ...item, lessonName: item.lessonName || courseName || "" });
    const scopeName = resolvedScope || item.lessonName || courseName || "";
    const rowItem = scopeName && scopeName !== item.lessonName ? { ...item, lessonName: scopeName } : item;
    li._unipaItemData = {
      id: rowItem.id,
      type: kind === "アンケート" ? "アンケート" : kind === "テスト" ? "テスト" : "課題",
      title: rowItem.title,
      date: rowItem.date,
      lessonName: scopeName
    };
    const outer = el("span");
    const spec = signSpecForType(kind);
    const sign = el("span", spec.signClass);
    const signText = el("span", "unipa-kind-text", spec.signText);
    sign.append(signText);
    outer.append(sign);
    if (rowItem.date) outer.append(document.createTextNode(" "), el("span", "textDate", rowItem.date));
    const link = el("a", "ui-commandlink ui-widget textTitle", rowItem.title);
    link.href = "#";
    link.addEventListener("click", (event) => {
      event.preventDefault();
      open(rowItem);
    });
    outer.append(document.createTextNode(" "), link);
    const from = scopeName || (kind === "アンケート" ? "アンケート" : "");
    if (from) {
      outer.append(
        document.createTextNode(" "),
        el("span", "textFrom", "["),
        el("span", "textFrom", from),
        el("span", "textFrom", "]")
      );
    }
    li.append(outer);
    return li;
  }

  function buildExtraRowsSignature(tasks, tests, unanswered, courseMap) {
    const parts = [];
    (tests || []).forEach((item) => {
      parts.push(`X:${item.id || item.title}:${item.date || ""}:${item.lessonName || ""}:${item.status || ""}`);
    });
    tasks.forEach((item) => {
      parts.push(`T:${item.id || item.title}:${item.date || ""}:${item.lessonName || ""}:${item.status || ""}`);
    });
    unanswered.forEach((item) => {
      parts.push(`Q:${item.id || item.title}:${item.date || ""}:${item.lessonName || courseMap?.[item.id] || ""}`);
    });
    return parts.join("|");
  }

  function isOfficialExtPanelNode(node) {
    return Boolean(node?.classList?.contains?.("unipa-hidden-official-row") || node?.closest?.("[data-unipa-ext-panel]"));
  }

  function injectImportantExtras(state) {
    const extraRowSelector = '#portalSupport li.ui-datalist-item[data-unipa-extension="true"]:not(.unipa-hidden-official-row)';
    if (!state || state.settings?.showImportantTab === false || state.settings?.portalConsolidationEnabled !== true) {
      document.querySelectorAll(extraRowSelector).forEach((node) => {
        if (!isOfficialExtPanelNode(node)) node.remove();
      });
      document.querySelectorAll("#portalSupport ul.ui-datalist-data:not(.unipa-hidden-official-list), #portalSupport .ui-datalist-content").forEach((node) => {
        if (!isOfficialExtPanelNode(node) && node.dataset) delete node.dataset.unipaExtraSig;
      });
      return;
    }
    const panel = findImportantPanel();
    if (!panel || !panel.isConnected) return;
    const tasks = visibleTasks(state);
    const tests = visibleTests(state);
    const unanswered = visiblePendingQuestionnaires(state);
    const list = panel.querySelector("ul.ui-datalist-data") || panel.querySelector(".ui-datalist-content");
    if (!list || !list.isConnected) return;

    document.querySelectorAll(extraRowSelector).forEach((node) => {
      if (!isOfficialExtPanelNode(node) && !list.contains(node)) node.remove();
    });

    const totalExpected = tasks.length + tests.length + unanswered.length;
    if (!totalExpected) {
      list.querySelectorAll('li.ui-datalist-item[data-unipa-extension="true"]').forEach((node) => node.remove());
      if (list.dataset) delete list.dataset.unipaExtraSig;
      return;
    }

    const sig = buildExtraRowsSignature(tasks, tests, unanswered, state.courseMap);
    const existingExtras = list.querySelectorAll('li.ui-datalist-item[data-unipa-extension="true"]');
    const firstChildIsExtra = list.firstElementChild?.dataset?.unipaExtension === "true";
    if (list.dataset?.unipaExtraSig === sig && existingExtras.length === totalExpected && firstChildIsExtra) {
      normalizeExtraSignWidths(panel);
      return;
    }

    const fragment = document.createDocumentFragment();
    tests.forEach((item) => fragment.append(officialExtraRow("テスト", item, openTaskItem)));
    tasks.forEach((item) => fragment.append(officialExtraRow(item.type === "アンケート" ? "アンケート" : "課題", item, openTaskItem)));
    unanswered.forEach((item) => fragment.append(officialExtraRow("アンケート", item, openQuestionnaireItem, state.courseMap?.[item.id] || "")));
    existingExtras.forEach((node) => node.remove());
    if (typeof list.prepend === "function") list.prepend(fragment);
    else if (typeof list.insertBefore === "function") list.insertBefore(fragment, list.firstChild || null);
    else list.append(fragment);
    if (list.dataset) list.dataset.unipaExtraSig = sig;
    const hasOfficialSign = Boolean(panel.querySelector('li.ui-datalist-item:not([data-unipa-extension="true"]) .signPortal'));
    if (hasOfficialSign && !normalizeExtraSignWidths(panel) && !panel.dataset.unipaWidthRetry) {
      panel.dataset.unipaWidthRetry = "1";
      const retry = () => {
        // パネルが画面から消えたら再試行の意味がなくなるため自分を外す。
        if (!panel.isConnected) {
          document.removeEventListener("click", retry, true);
          return;
        }
        if (normalizeExtraSignWidths(panel)) {
          delete panel.dataset.unipaWidthRetry;
          document.removeEventListener("click", retry, true);
        }
      };
      document.addEventListener("click", retry, true);
    }
  }

  // 追記行の分類枠幅を公式2文字枠にそろえる。非表示時は false を返し、呼び出し側で再試行する。
  function normalizeExtraSignWidths(panel) {
    const model = panel.querySelector('li.ui-datalist-item:not([data-unipa-extension="true"]) .signPortal');
    const width = model?.offsetWidth || 0;
    if (!width) return false;
    panel.querySelectorAll('li.ui-datalist-item[data-unipa-extension="true"] .signPortal').forEach((sign) => {
      sign.style.display = "inline-block";
      sign.style.width = `${width}px`;
      sign.style.textAlign = "center";
    });
    return true;
  }

  function insertAtPortal(target, node) {
    if (!target || !node) return;
    const anchor = target.closest?.(".ui-tabs") || target;
    if (anchor !== document.body && anchor.parentElement) anchor.insertAdjacentElement("beforebegin", node);
    else target.prepend(node);
  }

  function renderDashboard(state, target) {
    if (!target || !state) return;
    lastState = state;
    lastTarget = target;
    const prevPanel = document.getElementById(namespace.constants.PANEL_ID);
    const active = document.activeElement;
    const restoreTab = prevPanel && active && prevPanel.contains(active) ? active.dataset?.unipaTab || null : null;
    const restoreControl = prevPanel && active && prevPanel.contains(active) ? active.dataset?.unipaControl || null : null;
    const restoreSelStart = restoreControl && typeof active?.selectionStart === "number" ? active.selectionStart : null;
    const restoreSelEnd = restoreControl && typeof active?.selectionEnd === "number" ? active.selectionEnd : null;
    const targetTabFocus = pendingFocusTab || restoreTab;
    pendingFocusTab = null;
    prevPanel?.remove();
    document.getElementById(TEASER_ID)?.remove();
    const isPreview = isDashboardPreview(state);
    if (state.settings?.dashboardEnabled === false && !isPreview) return;
    if (state.dashboardProLocked && !isPreview) {
      const teaser = el("section", "unipa-dashboard-pro-teaser");
      teaser.id = TEASER_ID;
      teaser.dataset.unipaExtension = "pro-teaser";
      teaser.setAttribute("aria-label", "学習ダッシュボード（Pro 限定）");
      const info = el("div", "unipa-dashboard-pro-teaser__info");
      info.append(
        el("span", "unipa-pro-badge", "Pro"),
        el("strong", "", "学習ダッシュボード"),
        el("span", "unipa-dashboard-pro-teaser__desc", "未提出課題・未回答アンケート・未受験テストを一画面に集約（未認証時はプレビューのみ）")
      );
      const previewBtn = button("プレビューを見る（30秒）", "unipa-button is-primary", () => {
        namespace.proPreview?.start?.(["dashboard"]);
      });
      previewBtn.dataset.unipaProPreviewTrigger = "dashboard";
      teaser.append(info, previewBtn);
      insertAtPortal(target, teaser);
      return;
    }
    const panel = el("section", `unipa-dashboard${isPreview ? " is-pro-preview" : ""}`);
    panel.id = namespace.constants.PANEL_ID;
    panel.dataset.unipaExtension = "true";
    if (isPreview) panel.dataset.unipaProPreview = "true";
    panel.setAttribute("aria-label", isPreview ? "学習ダッシュボード（Pro プレビュー）" : "学習ダッシュボード");

    const header = el("header", "unipa-dashboard__header");
    const titleGroup = el("div", "unipa-dashboard__title");
    titleGroup.append(el("h2", "", "学習ダッシュボード"));
    if (isPreview) {
      titleGroup.append(el("span", "unipa-pro-badge", "Pro プレビュー（閲覧のみ）"));
    }
    const actions = el("div", "unipa-dashboard__actions");
    if (isPreview) {
      const endBtn = button("プレビュー終了", "unipa-text-button", () => {
        namespace.proPreview?.stop?.();
      });
      endBtn.dataset.unipaProPreviewStop = "true";
      actions.append(endBtn);
    }
    const taskSearchBtn = button("", "unipa-button is-primary is-task-search-cta", guardPreviewAction(state, () => {
      try {
        const result = namespace.updateWizard?.start?.();
        if (result?.catch) {
          result.catch((error) => {
            console.error("[k-smappyon] update guide failed", error);
            namespace.utils.debugLog?.("wizard", "起動失敗", { message: error?.message || String(error) });
          });
        } else if (!namespace.updateWizard?.start) {
          namespace.utils.debugLog?.("wizard", "起動失敗", { reason: "未定義" });
        }
      } catch (error) {
        console.error("[k-smappyon] update guide failed", error);
      }
    }));
    const searchSvg = namespace.utils?.createSvgIcon?.(["M11 4a7 7 0 1 0 0 14a7 7 0 0 0 0-14z", "M21 21l-4.35-4.35"], { size: 16, strokeWidth: 2.2 });
    if (searchSvg) taskSearchBtn.append(searchSvg);
    taskSearchBtn.append(document.createTextNode("課題検索"));
    taskSearchBtn.dataset.unipaControl = "task-search";
    actions.append(taskSearchBtn);
    header.append(titleGroup, actions);

    const testsCount = visibleTests(state).length;
    const tabs = [["overview", "重要・期限あり"]];
    if (state.settings?.dashboardShowTasks !== false) tabs.push(["tasks", "課題"]);
    if (state.settings?.dashboardShowQuestionnaires !== false) tabs.push(["questionnaires", "アンケート"]);
    if (state.settings?.dashboardShowTests !== false && testsCount) tabs.push(["tests", `テスト (${testsCount})`]);
    if (state.settings?.dashboardShowAttendance === true) tabs.push(["attendance", "出欠"]);
    if (state.settings?.dashboardShowSubmitted !== false) tabs.push(["submitted", "提出・回答済み"]);
    if (!tabs.some(([value]) => value === activeTab)) activeTab = "overview";
    const nav = el("div", "unipa-dashboard__tabs");
    nav.setAttribute("role", "tablist");
    nav.setAttribute("aria-label", "学習ダッシュボードの切り替えタブ");
    tabs.forEach(([value, label]) => {
      const isSelected = activeTab === value;
      const tab = button(label, `unipa-tab${isSelected ? " is-active" : ""}`, () => {
        switchTab(value, { announce: `${label}タブを表示しました` });
      });
      tab.id = `unipa-tab-${value}`;
      tab.dataset.unipaTab = value;
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-selected", String(isSelected));
      tab.setAttribute("aria-controls", `unipa-tabpanel-${value}`);
      tab.tabIndex = isSelected ? 0 : -1;
      nav.append(tab);
    });
    nav.addEventListener("keydown", (event) => {
      const keys = ["ArrowRight", "ArrowLeft", "Home", "End"];
      if (!keys.includes(event.key) || !tabs.length) return;
      const currentIdx = Math.max(0, tabs.findIndex(([value]) => value === activeTab));
      let nextIdx = currentIdx;
      if (event.key === "ArrowRight") nextIdx = (currentIdx + 1) % tabs.length;
      else if (event.key === "ArrowLeft") nextIdx = (currentIdx - 1 + tabs.length) % tabs.length;
      else if (event.key === "Home") nextIdx = 0;
      else if (event.key === "End") nextIdx = tabs.length - 1;
      event.preventDefault();
      const [nextValue, nextLabel] = tabs[nextIdx];
      switchTab(nextValue, { focusTab: true, announce: `${nextLabel}タブを表示しました` });
    });

    const content = el("div", "unipa-dashboard__content");
    content.id = `unipa-tabpanel-${activeTab}`;
    content.setAttribute("role", "tabpanel");
    content.setAttribute("aria-labelledby", `unipa-tab-${activeTab}`);
    content.tabIndex = 0;
    content.append(renderTabContent(state));
    panel.append(header, nav, content);
    getLiveRegion(panel);
    insertAtPortal(target, panel);
    if (targetTabFocus) {
      Array.from(panel.querySelectorAll("[data-unipa-tab]")).find((n) => n.dataset.unipaTab === targetTabFocus)?.focus({ preventScroll: true });
    } else if (restoreControl) {
      const restored = panel.querySelector(`[data-unipa-control='${restoreControl}']`);
      restored?.focus({ preventScroll: true });
      if (restored && restoreSelStart !== null && restoreSelEnd !== null && typeof restored.setSelectionRange === "function") {
        try { restored.setSelectionRange(restoreSelStart, restoreSelEnd); } catch (_error) {}
      }
    }
  }

  function cleanDomText(node) {
    return String(node?.textContent || "").replace(/[\s　]+/g, " ").trim();
  }

  function insertBeforeAnchor(anchor, node) {
    if (!anchor?.parentElement || !node) return;
    anchor.parentElement.insertBefore(node, anchor);
  }

  function insertAfterAnchor(anchor, node) {
    if (!anchor?.parentElement || !node) return;
    anchor.parentElement.insertBefore(node, anchor.nextSibling || null);
  }

  function extractOfficialRowMeta(row, signEl) {
    if (!row) return null;
    if (row._unipaItemData?.title) return { ...row._unipaItemData };
    const domSelectors = namespace.selectors?.DOM || {};
    const title = cleanDomText(row.querySelector(domSelectors.textTitle || ".textTitle"))
      || Array.from(row.querySelectorAll("a") || []).map(cleanDomText).find(Boolean)
      || "";
    if (!title) return null;
    const rawSign = cleanDomText(signEl);
    const type = /アンケ/.test(rawSign)
      ? "アンケート"
      : /テスト/.test(rawSign)
        ? "テスト"
        : (/課題/.test(rawSign) || signEl?.classList?.contains?.("signPortalKadai"))
          ? "課題"
          : (rawSign || "掲示");
    const date = cleanDomText(row.querySelector(domSelectors.textDate || ".textDate"));
    const fromRaw = Array.from(row.querySelectorAll(domSelectors.textFrom || ".textFrom"))
      .map((node) => cleanDomText(node))
      .join("")
      .replace(/^\[|\]$/g, "")
      .trim();
    const cleanedFrom = /^(?:アンケート|掲示|重要|期限あり)$/.test(fromRaw) ? "" : fromRaw;
    const lessonCard = typeof row.closest === "function" ? row.closest(domSelectors.lessonArea || ".lessonArea") : null;
    const rawCardTitle = lessonCard ? cleanDomText(lessonCard.querySelector(domSelectors.lessonTitle || ".lessonTitle")) : "";
    const cleanedCard = rawCardTitle ? (namespace.scanner?.cleanCourseLabel?.(rawCardTitle) || rawCardTitle) : "";
    const lessonName = cleanedCard || cleanedFrom;
    const from = cleanedFrom || cleanedCard;
    const source = lessonCard
      ? "lesson-keiji"
      : (typeof row.closest === "function" && row.closest("#portalSupport") ? "portal-support" : "");
    return {
      type,
      title,
      date,
      lessonName,
      from,
      ...(rawCardTitle && rawCardTitle !== lessonName ? { rawLessonName: rawCardTitle } : {}),
      source
    };
  }

  function renderPortalDateBadges(state) {
    if (!state) return;
    lastState = state;
    const domSelectors = namespace.selectors?.DOM || {};
    const portalDate = document.querySelector?.(domSelectors.portalDate || "#portalDate");
    const dateDisp = portalDate?.querySelector?.(domSelectors.portalDateDisp || ".dateDisp") || portalDate?.querySelector?.(".dateDisp");
    if (!portalDate || !dateDisp || !dateDisp.parentElement) return;

    dateDisp.parentElement.classList?.add?.("unipa-portal-date-row");
    const tasksCount = visibleTasks(state).length;
    const unansweredCount = visiblePendingQuestionnaires(state).length;

    let wrap = document.getElementById("unipa-portal-date-badges");
    if (!wrap) {
      wrap = el("div", "unipa-portal-date-badges");
      wrap.id = "unipa-portal-date-badges";
      wrap.dataset.unipaExtension = "true";
      insertAfterAnchor(dateDisp, wrap);
    } else if (wrap.previousElementSibling !== dateDisp) {
      insertAfterAnchor(dateDisp, wrap);
    }
    const badgeSig = `${tasksCount}:${unansweredCount}:${state.settings?.dashboardEnabled !== false}`;
    if (wrap.dataset.unipaBadgeSig === badgeSig && wrap.children.length === 2) return;
    wrap.dataset.unipaBadgeSig = badgeSig;
    wrap.textContent = "";

    const createPortalBadge = (value, label, signVariant, kindKey, handler) => {
      const badge = button("", `signPortal unipa-portal-date-badge ${signVariant}`, handler);
      badge.dataset.unipaExtension = "true";
      badge.append(el("strong", "", String(value)), el("span", "", label));
      badge.dataset.unipaDateBadge = kindKey;
      badge.setAttribute("aria-label", `${label} ${value}件の一覧を表示`);
      return badge;
    };

    const tasksBadge = createPortalBadge(tasksCount, "未提出", tasksCount ? "signPortalKadai" : "signPortalJugyohyoka", "tasks", () => {
      const dashPanel = document.getElementById(namespace.constants.PANEL_ID);
      if (dashPanel && state?.settings?.dashboardEnabled !== false) {
        switchTab("tasks", { focusTab: true, announce: "未提出課題タブを表示しました" });
        dashPanel.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
        return;
      }
      const deadlineTab = Array.from(document.querySelectorAll("#portalSupport .ui-tabs-nav a"))
        .find((node) => /期限あり/.test(node.textContent || "") && !node.closest("li")?.classList?.contains("unipa-user-hidden"));
      if (deadlineTab) deadlineTab.click();
      else navigateRoute("profile");
    });

    const unansweredBadge = createPortalBadge(unansweredCount, "未回答", unansweredCount ? "signPortalKeiji" : "signPortalJugyohyoka", "questionnaires", () => {
      const dashPanel = document.getElementById(namespace.constants.PANEL_ID);
      if (dashPanel && state?.settings?.dashboardEnabled !== false) {
        switchTab("questionnaires", { focusTab: true, announce: "アンケートタブを表示しました" });
        dashPanel.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
        return;
      }
      navigateRoute("questionnaires");
    });

    wrap.append(tasksBadge, unansweredBadge);
  }

  function enhanceOfficialPortal(state) {
    if (!state) return;
    lastState = state;
    const domSelectors = namespace.selectors?.DOM || {};
    const signSelector = domSelectors.signPortal || ".signPortal";
    const rowSelector = [
      domSelectors.portalListItem || "#portalSupport .ui-datalist-item",
      domSelectors.lessonKeijiScanItem || domSelectors.lessonKeijiItem || ".lessonKeijiArea p, .lessonKeijiArea li"
    ].join(", ");

    document.querySelectorAll?.(rowSelector).forEach((row) => {
      if (row.closest?.("[data-unipa-ext-panel]")) return;
      const signEl = row.querySelector?.(signSelector);
      if (!signEl) return;
      const item = extractOfficialRowMeta(row, signEl);
      if (!item) return;

      let trashBtn = row.querySelector?.(".unipa-trash-btn");
      if (!trashBtn) {
        trashBtn = createTrashButton(item.title, (targetItem) => toggleHiddenItem(lastState || state, targetItem, true));
        insertBeforeAnchor(signEl, trashBtn);
      }
      trashBtn._unipaItemData = item;

      const hidden = isHidden(item, state);
      row.classList?.toggle?.("unipa-user-hidden", hidden);

      const isCompletableTask = item.type === "課題" || item.type === "アンケート" || item.type === "テスト";
      const statusText = isCompletableTask
        ? (namespace.dataProcessor?.extractStatusText?.(row)
          || cleanDomText(row.querySelector?.(".sign, .ans, dd.stateIcon")))
        : "";
      // .signAlreadyAns は「回答中」でも付く公式クラスのため完了判定に使わない。
      // 掲示・コース行は何度閲覧・確認しても完了非表示にしない。
      const completed = isCompletableTask && (
        isTaskCompleted(item, state)
        || Boolean(namespace.dataProcessor?.isSubmittedAssignmentStatus?.(statusText, row))
        || /回答済/.test(statusText)
      );
      row.classList?.toggle?.("unipa-item-completed", completed);
      row.classList?.toggle?.("unipa-completed-hidden", completed);
      if (hidden || completed) row.setAttribute?.("aria-hidden", "true");
      else row.removeAttribute?.("aria-hidden");

      // 公式「重要」等のポータル行でも、授業名が把握済みの課題/アンケート/テストはクラスプロファイルへ直行できるようにする
      if (!completed && !hidden && (item.type === "課題" || item.type === "アンケート" || item.type === "テスト") && row.closest?.("#portalSupport")) {
        const titleLink = row.querySelector?.("a.textTitle, a.ui-commandlink");
        if (titleLink && !titleLink.closest?.("[data-unipa-extension='true']")) {
          const resolvedCourse = resolveKnownCourse(item);
          titleLink._unipaOfficialItem = resolvedCourse ? { ...item, lessonName: resolvedCourse } : item;
          if (!titleLink.dataset.unipaDirectLinkBound) {
            titleLink.dataset.unipaDirectLinkBound = "1";
            titleLink.addEventListener("click", (event) => {
              if (document.documentElement.dataset.unipaExtensionEnabled === "false") return;
              const targetItem = titleLink._unipaOfficialItem || item;
              const course = resolveKnownCourse(targetItem);
              const href = String(titleLink.getAttribute?.("href") || "").trim();
              const onclick = String(titleLink.getAttribute?.("onclick") || "").trim();
              const isDead = !onclick && (!href || href === "#");
              if (!course && !(targetItem.type === "課題" && isDead)) return;
              event.preventDefault();
              event.stopPropagation();
              openTaskItem({ ...targetItem, sourceElement: null });
            });
          }
        }
      }
    });

    document.querySelectorAll?.(domSelectors.enqHeaderGrid || ".enqHeaderGrid").forEach((grid) => {
      const title = cleanDomText(grid.querySelector?.(".enqName a, .enqName"));
      if (!title) return;
      const statusText = cleanDomText(grid.querySelector?.(".sign, .ans"));
      const lessonName = namespace.scanner?.getCourseContext?.() || "";
      const date = cleanDomText(grid.querySelector?.(".kigen"));
      const item = { type: "アンケート", title, lessonName, date, statusText };

      let trashBtn = grid.querySelector?.(".unipa-trash-btn");
      if (!trashBtn) {
        trashBtn = createTrashButton(title, (targetItem) => toggleHiddenItem(lastState || state, targetItem, true));
        const anchor = grid.querySelector?.(".enqName")?.closest?.("td") || grid.querySelector?.("td") || grid;
        anchor.prepend?.(trashBtn);
      }
      trashBtn._unipaItemData = item;

      const hidden = isHidden(item, state);
      grid.classList?.toggle?.("unipa-user-hidden", hidden);
      // 文言と保存済み完了状態のみで判定し、.signAlreadyAns クラスで「回答中」を誤判定しない
      const completed = /回答済/.test(statusText) || isTaskCompleted(item, state);
      grid.classList?.toggle?.("unipa-item-completed", completed);
    });

    const courseName = namespace.scanner?.getCourseContext?.() || "";
    const assignSel = domSelectors.assignmentTableRow || "[id='funcForm:gakKdiTstList_data'] tr[data-ri], [id$='gakKdiTstList_data'] tr[data-ri]";
    document.querySelectorAll?.(assignSel).forEach((row) => {
      const title = cleanDomText(row.querySelector?.(".colSizeTitle a, .colSizeTitle"));
      if (!title) return;
      const statusText = cleanDomText(row.querySelector?.(".sign"));
      const completed = Boolean(namespace.dataProcessor?.isSubmittedAssignmentStatus?.(statusText, row))
        || isTaskCompleted({ type: "課題", title, lessonName: courseName, statusText }, state);
      row.classList?.toggle?.("unipa-item-completed", completed);
    });

    const portalDateText = cleanDomText(document.querySelector?.(domSelectors.portalDateDisp || "#portalDate .dateDisp"));
    const allDaySel = domSelectors.portalAllDayItem || "#portalSchedule1 .ourscheduleArea p, #portalSchedule1 .myscheduleArea .ui-datalist-item, #portalSchedule1 .myscheduleArea p";
    document.querySelectorAll?.(allDaySel).forEach((row) => {
      if (row.closest?.("[data-unipa-extension='true']")) return;
      if (row.parentElement?.closest?.(".unipa-allday-row")) return;
      const link = row.querySelector?.("a");
      if (!link && row.querySelector?.("button:not(.unipa-trash-btn)")) return;
      const linkText = link ? cleanDomText(link) : "";
      const title = linkText || cleanDomText(row);
      if (!title || /^マイスケジュール追加$/.test(title)) return;
      const item = { type: "終日予定", title, date: portalDateText, lessonName: "", source: "allday" };
      row.classList?.add?.("unipa-allday-row");
      let trashBtn = row.querySelector?.(".unipa-trash-btn");
      if (!trashBtn) {
        trashBtn = createTrashButton(title, (targetItem) => toggleHiddenItem(lastState || state, targetItem, true));
        const anchor = row.querySelector?.(".keijiTitle") || link || row.firstChild;
        if (anchor && anchor.parentElement === row) row.insertBefore(trashBtn, anchor);
        else row.prepend?.(trashBtn);
      }
      trashBtn._unipaItemData = item;
      const hidden = isHidden(item, state);
      row.classList?.toggle?.("unipa-user-hidden", hidden);
      if (hidden) row.setAttribute?.("aria-hidden", "true");
      else row.removeAttribute?.("aria-hidden");
    });

    document.querySelectorAll?.("#portalSchedule1 .ourscheduleArea").forEach((area) => {
      const rows = Array.from(area.querySelectorAll?.("p.unipa-allday-row") || []);
      const allHidden = rows.length > 0 && rows.every((row) => row.classList?.contains?.("unipa-user-hidden"));
      area.classList?.toggle?.("unipa-allday-empty", allHidden);
    });
  }

  function resolveTabPanelByLink(anchor, nav = null, panelsWrap = null) {
    if (!anchor) return null;
    try {
      const hash = new URL(anchor.href, location.href).hash;
      if (hash && hash.length > 1) {
        const panel = document.getElementById(decodeURIComponent(hash.slice(1)));
        if (panel) return panel;
      }
    } catch (_error) {}
    const li = anchor.closest?.("li");
    const ariaControls = li?.getAttribute?.("aria-controls");
    if (ariaControls) {
      const controlled = document.getElementById(ariaControls);
      if (controlled) return controlled;
    }
    if (nav && panelsWrap && li) {
      const officialLis = Array.from(nav.children || []).filter((node) => !node?.dataset?.unipaExtension);
      const officialPanels = Array.from(panelsWrap.children || []).filter(
        (node) => node.classList?.contains?.("ui-tabs-panel") && !node?.dataset?.unipaExtension
      );
      const idx = officialLis.indexOf(li);
      if (idx >= 0 && officialPanels[idx]) return officialPanels[idx];
    }
    return null;
  }

  const OFFICIAL_EXT_TAB_SPECS = [
    { key: "lessonBulletins", liId: "unipa-ext-tab-lesson-bulletins-li", panelId: "unipa-ext-tab-lesson-bulletins", extKind: "lesson-bulletins-tab" },
    { key: "tests", liId: "unipa-ext-tab-tests-li", panelId: "unipa-ext-tab-tests", extKind: "tests-tab" },
    { key: "submitted", liId: "unipa-ext-tab-submitted-li", panelId: "unipa-ext-tab-submitted", extKind: "submitted-tab" },
    { key: "hidden", liId: "unipa-ext-tab-hidden-li", panelId: "unipa-ext-tab-hidden", extKind: "hidden-tab" }
  ];

  const PORTAL_TAB_ICON_PATHS = {
    important: ["M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z", "M12 8v4", "M12 16h.01"],
    deadline: ["M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z", "M12 6v6l4 2"],
    lessonBulletins: ["M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21V5.5z", "M8 7h8", "M8 11h6"],
    tests: ["M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z", "M14 3v5h5", "M9 13h6", "M9 17h3"],
    submitted: ["M22 11.08V12a10 10 0 1 1-5.93-9.14", "M9 11l3 3L22 4"],
    hidden: ["M3 6h18", "M8 6V4h8v2", "M19 6l-1 14H6L5 6", "M10 11v6", "M14 11v6"]
  };

  function ensurePortalTabIcon(anchor, iconKey, labelText = null) {
    if (!anchor) return;
    const paths = PORTAL_TAB_ICON_PATHS[iconKey];
    if (labelText !== null) {
      let labelEl = anchor.querySelector?.(".unipa-portal-tab-label");
      if (!labelEl) {
        anchor.textContent = "";
        labelEl = el("span", "unipa-portal-tab-label", labelText);
        anchor.append(labelEl);
      } else if (labelEl.textContent !== labelText) {
        labelEl.textContent = labelText;
      }
    }
    if (!paths) return;
    const existingIcon = anchor.querySelector?.(".unipa-portal-tab-icon");
    if (!existingIcon) {
      const svg = namespace.utils?.createSvgIcon?.(paths, {
        className: "unipa-portal-tab-icon",
        size: 14,
        strokeWidth: 2,
        extension: true
      });
      if (svg) {
        svg.dataset.unipaTabIcon = iconKey;
        anchor.prepend?.(svg);
      }
    }
    anchor.closest?.("li")?.classList?.add?.("unipa-portal-tab-with-icon");
  }

  function createOfficialExtRow({ signClass, signText, title, date, from, leftControl, rightControl, extraBadge = null, onOpen, extraRowClass = "" }) {
    const li = el("li", `ui-datalist-item unipa-hidden-official-row unipa-ext-official-row${extraRowClass ? ` ${extraRowClass}` : ""}`);
    li.dataset.unipaExtension = "true";
    const wrap = el("span", "unipa-hidden-official-wrap");
    if (leftControl) wrap.append(leftControl);
    wrap.append(el("span", signClass, signText));
    if (extraBadge) wrap.append(extraBadge);
    if (date) wrap.append(el("span", "textDate unipa-hidden-date", date));
    if (typeof onOpen === "function") {
      const link = el("a", "ui-commandlink ui-widget textTitle unipa-hidden-title", title);
      link.href = "#";
      link.addEventListener("click", (event) => {
        event.preventDefault();
        onOpen();
      });
      wrap.append(link);
    } else {
      wrap.append(el("span", "textTitle unipa-hidden-title", title));
    }
    if (from) wrap.append(el("span", "textFrom unipa-hidden-from", `[${from}]`));
    if (rightControl) wrap.append(rightControl);
    li.append(wrap);
    return li;
  }

  function syncOfficialSelection(officialLi, officialPanel, nav, officialPanels) {
    if (officialLi) {
      Array.from(nav?.children || []).forEach((li) => {
        if (li?.dataset?.unipaExtension) return;
        const isTarget = li === officialLi;
        li.classList?.toggle?.("ui-tabs-selected", isTarget);
        li.classList?.toggle?.("ui-state-active", isTarget);
        li.setAttribute?.("aria-selected", String(isTarget));
      });
    }
    if (officialPanel) {
      (officialPanels || []).forEach((panel) => {
        const isTarget = panel === officialPanel;
        panel.style.display = isTarget ? "block" : "none";
        if (isTarget) panel.classList?.remove?.("ui-helper-hidden");
        panel.setAttribute?.("aria-hidden", String(!isTarget));
      });
    }
  }

  function activateOfficialExtPanel(tabsRoot, activeKey, clickedAnchor = null) {
    const nav = tabsRoot?.querySelector?.(".ui-tabs-nav");
    const panelsWrap = tabsRoot?.querySelector?.(".ui-tabs-panels");
    if (!nav || !panelsWrap) return;

    const extLis = new Map();
    const extPanels = new Map();
    OFFICIAL_EXT_TAB_SPECS.forEach((spec) => {
      const li = document.getElementById(spec.liId);
      const panel = document.getElementById(spec.panelId);
      if (li) extLis.set(spec.key, li);
      if (panel) extPanels.set(spec.key, panel);
    });

    const allPanels = Array.from(panelsWrap.children || []).filter((node) => node.classList?.contains?.("ui-tabs-panel"));
    const isHiddenByExt = (node) => Boolean(node?.classList?.contains?.("unipa-user-hidden"));
    const setSupportEmptyHidden = (node, hidden) => {
      if (!node) return;
      if (hidden) {
        node.classList?.add?.("unipa-user-hidden");
        if (node.dataset) node.dataset.unipaHiddenReason = "portal-support-empty";
      } else if (node.dataset?.unipaHiddenReason === "portal-support-empty") {
        node.classList?.remove?.("unipa-user-hidden");
        delete node.dataset.unipaHiddenReason;
      }
    };
    const visibleOfficialLis = Array.from(nav.children || []).filter((li) => !li?.dataset?.unipaExtension && !isHiddenByExt(li));
    const portalSupportEl = tabsRoot.closest?.("#portalSupport") || document.getElementById?.("portalSupport") || null;
    if (!visibleOfficialLis.length && !extLis.size) {
      allPanels.forEach((panel) => {
        panel.style.display = "none";
        panel.setAttribute?.("aria-hidden", "true");
      });
      setSupportEmptyHidden(panelsWrap, true);
      const hasShortcutBtns = Boolean(nav.querySelector?.('li[data-unipa-extension="portal-nav-shortcut"]'));
      setSupportEmptyHidden(portalSupportEl, !hasShortcutBtns);
      return;
    }
    setSupportEmptyHidden(panelsWrap, false);
    setSupportEmptyHidden(portalSupportEl, false);

    const targetLi = activeKey ? extLis.get(activeKey) : null;
    const targetPanel = activeKey ? extPanels.get(activeKey) : null;

    if (targetLi && targetPanel) {
      Array.from(nav.children || []).forEach((li) => {
        const isTarget = li === targetLi;
        li.classList?.toggle?.("ui-tabs-selected", isTarget);
        li.classList?.toggle?.("ui-state-active", isTarget);
        li.setAttribute?.("aria-selected", String(isTarget));
      });
      allPanels.forEach((panel) => {
        const isTarget = panel === targetPanel;
        panel.style.display = isTarget ? "block" : "none";
        if (isTarget) panel.classList?.remove?.("ui-helper-hidden");
        panel.setAttribute?.("aria-hidden", String(!isTarget));
      });
      return;
    }

    const wasExtActive = Boolean(clickedAnchor) && (
      Array.from(extLis.values()).some((li) =>
        li.classList?.contains?.("ui-tabs-selected") || li.classList?.contains?.("ui-state-active")
      ) ||
      Array.from(extPanels.values()).some((panel) => panel.style?.display === "block")
    );

    extLis.forEach((li) => {
      li.classList?.remove?.("ui-tabs-selected", "ui-state-active");
      li.setAttribute?.("aria-selected", "false");
    });
    extPanels.forEach((panel) => {
      panel.style.display = "none";
      panel.setAttribute?.("aria-hidden", "true");
    });

    const officialPanels = allPanels.filter((panel) => !panel?.dataset?.unipaExtension);
    if (clickedAnchor) {
      // PrimeFaces 無し環境、または拡張タブからの復帰時のみ公式選択状態を切り替える
      if (wasExtActive || typeof window.PrimeFaces === "undefined") {
        const officialLi = clickedAnchor.closest?.("li");
        const officialPanel = resolveTabPanelByLink(clickedAnchor, nav, panelsWrap);
        syncOfficialSelection(officialLi, officialPanel, nav, officialPanels);
      }
      return;
    }

    // rescan / 再描画時は現在表示中の公式タブ（「重要」「期限あり」等）を絶対に戻さない
    const hasVisibleOfficialPanel = officialPanels.some((panel) =>
      !isHiddenByExt(panel) &&
      panel.style?.display !== "none" &&
      !panel.classList?.contains?.("ui-helper-hidden") &&
      panel.getAttribute?.("aria-hidden") !== "true"
    );
    if (hasVisibleOfficialPanel) return;

    const currentOfficialLi = visibleOfficialLis.find((li) =>
      li.classList?.contains?.("ui-tabs-selected") ||
      li.classList?.contains?.("ui-state-active") ||
      li.getAttribute?.("aria-selected") === "true"
    );
    const fallbackLi = currentOfficialLi || visibleOfficialLis[0] || null;
    if (!fallbackLi) {
      const fallbackExtKey = OFFICIAL_EXT_TAB_SPECS.map((spec) => spec.key).find((key) => extLis.has(key) && extPanels.has(key));
      if (fallbackExtKey) {
        const autoLi = extLis.get(fallbackExtKey);
        const autoPanel = extPanels.get(fallbackExtKey);
        Array.from(nav.children || []).forEach((li) => {
          const isTarget = li === autoLi;
          li.classList?.toggle?.("ui-tabs-selected", isTarget);
          li.classList?.toggle?.("ui-state-active", isTarget);
          li.setAttribute?.("aria-selected", String(isTarget));
        });
        allPanels.forEach((panel) => {
          const isTarget = panel === autoPanel;
          panel.style.display = isTarget ? "block" : "none";
          if (isTarget) panel.classList?.remove?.("ui-helper-hidden");
          panel.setAttribute?.("aria-hidden", String(!isTarget));
        });
      }
      return;
    }
    const fallbackPanel = resolveTabPanelByLink(fallbackLi?.querySelector?.("a"), nav, panelsWrap)
      || officialPanels.find((panel) => !isHiddenByExt(panel))
      || null;
    syncOfficialSelection(fallbackLi, fallbackPanel, nav, officialPanels);
  }

  function renderSearchableExtTabPanel({
    panel,
    state,
    cfg,
    searchId,
    placeholder,
    noMatchPrefix,
    queryValue,
    onQueryChange,
    getItems,
    filterItems,
    fullSig
  }) {
    let searchInput = panel.querySelector(`#${searchId}`);
    let countEl = panel.querySelector(".unipa-submitted-search__count");
    let resultsHost = panel.querySelector(".unipa-submitted-results");
    const renderRows = (sourceItems, q, activeState = lastState || state) => {
      if (!resultsHost) return;
      resultsHost.textContent = "";
      const filtered = filterItems(sourceItems, q, activeState);
      if (countEl) countEl.textContent = `${filtered.length}/${sourceItems.length}件`;
      if (!sourceItems.length) {
        resultsHost.append(el("div", "unipa-hidden-official-empty", cfg.empty));
        return;
      }
      if (!filtered.length) {
        resultsHost.append(el("div", "unipa-hidden-official-empty", `「${String(q || "").trim()}」に一致する${noMatchPrefix}はありません。`));
        return;
      }
      const list = el("ul", "ui-datalist-data unipa-hidden-official-list");
      filtered.forEach((item) => list.append(cfg.buildRow(item)));
      resultsHost.append(list);
    };
    let rebuilt = false;
    if (!searchInput || !resultsHost) {
      rebuilt = true;
      panel.textContent = "";
      const { bar, input, count } = createSubmittedSearchBar({
        id: searchId,
        value: queryValue,
        totalCount: cfg.items.length,
        filteredCount: filterItems(cfg.items, queryValue, state).length,
        placeholder,
        onInput: (q) => {
          onQueryChange(q);
          const curState = lastState || state;
          renderRows(getItems(curState), q, curState);
        }
      });
      searchInput = input;
      countEl = count;
      resultsHost = el("div", "unipa-submitted-results");
      panel.append(bar, resultsHost);
    }
    if (rebuilt || panel.dataset?.unipaTabSig !== fullSig) {
      renderRows(cfg.items, queryValue, state);
      if (panel.dataset) panel.dataset.unipaTabSig = fullSig;
    }
  }

  function renderOfficialExtensionTabs(state) {
    if (!state) return;
    lastState = state;
    const tabsRoot = document.querySelector?.("#portalSupport .ui-tabs");
    const nav = tabsRoot?.querySelector?.(".ui-tabs-nav");
    const panelsWrap = tabsRoot?.querySelector?.(".ui-tabs-panels");
    if (!tabsRoot || !nav || !panelsWrap) return;

    if (!nav.dataset.unipaHiddenBind) {
      nav.dataset.unipaHiddenBind = "1";
      nav.addEventListener("click", (event) => {
        const link = event.target?.closest?.("li > a");
        const li = link?.closest?.("li");
        if (!li || !nav.contains(li)) return;
        if (li.dataset?.unipaExtension === "shortcut-tab" || li.dataset?.unipaExtension === "portal-nav-shortcut") return;
        const extKey = li.dataset?.unipaExtKey || null;
        if (extKey) {
          event.preventDefault();
          event.stopPropagation();
          activeOfficialExtTab = extKey;
          activateOfficialExtPanel(tabsRoot, extKey);
          if (extKey === "lessonBulletins") {
            const rawCount = (lastState || state)?.lessonBulletins?.length || 0;
            const domRowSel = domSelectors.lessonKeijiScanItem || domSelectors.lessonKeijiItem || ".lessonKeijiArea p, .lessonKeijiArea li";
            const domBulletinCount = Array.from(document.querySelectorAll?.(
              domRowSel.split(",").map((p) => p.trim()).filter(Boolean).flatMap((p) => [
                `${domSelectors.portalLessonList || "#portalLessonList"} ${p}`,
                `${domSelectors.portalSchedule2 || "#portalSchedule2"} ${p}`
              ]).join(", ")
            ) || []).length;
            if (rawCount === 0 || domBulletinCount > rawCount) {
              Promise.resolve(namespace.deadlineDashboard?.rescan?.()).catch(() => {});
            }
          }
          return;
        }
        activeOfficialExtTab = null;
        activateOfficialExtPanel(tabsRoot, null, link);
      });
    }

    const lessonBulletinList = visibleLessonBulletins(state);
    const testsList = visibleTests(state);
    const submittedList = submittedAssignmentItems(state);
    const hiddenList = hiddenEntries(state);
    const hasKnownCourseSource = Boolean(
      (state?.enrolledCourses || []).length
      || document.querySelector?.("#portalLessonList .lessonArea, #portalSchedule2 .lessonArea")
    );

    const configs = {
      lessonBulletins: {
        visible: state.settings?.showLessonBulletinTab !== false,
        label: lessonBulletinList.length ? `履修授業の掲示 (${lessonBulletinList.length})` : "履修授業の掲示",
        items: lessonBulletinList,
        empty: hasKnownCourseSource
          ? "履修授業の掲示はありません。"
          : "現在表示できる履修授業の掲示はありません。下の「履修授業」タブや「掲示」画面を開くと履修科目の掲示が自動取得されます。",
        buildRow: (entry) => {
          const trashBtn = createTrashButton(entry.title, (target) => toggleHiddenItem(lastState || state, target, true));
          trashBtn._unipaItemData = entry;
          const fallbackSpec = signSpecForType(entry.type);
          const signClass = entry.signClass || fallbackSpec.signClass;
          const signText = entry.signText || fallbackSpec.signText;
          const newBadge = entry.isNew ? el("span", "unipa-lesson-bulletin-new", "新着") : null;
          const row = createOfficialExtRow({
            signClass,
            signText,
            extraBadge: newBadge,
            title: entry.title,
            date: entry.date,
            from: entry.lessonName || entry.from,
            leftControl: trashBtn,
            onOpen: () => openLessonBulletinItem(entry),
            extraRowClass: "is-lesson-bulletin-entry"
          });
          if (state?.settings?.courseColorCodingEnabled !== false && entry.lessonName) {
            const palette = namespace.courseColors?.colorForCourse?.(entry.lessonName);
            if (palette?.border) row.style?.setProperty?.("--unipa-lesson-accent", palette.border);
          }
          return row;
        }
      },
      tests: {
        visible: state.settings?.showTestsTab !== false && testsList.length > 0,
        label: "テスト",
        items: testsList,
        empty: "",
        buildRow: (entry) => {
          const trashBtn = createTrashButton(entry.title, (target) => toggleHiddenItem(lastState || state, target, true));
          trashBtn._unipaItemData = entry;
          return createOfficialExtRow({
            signClass: "signPortal signPortalTest signPortalLetterSpace unipa-kind-test",
            signText: "テスト",
            title: entry.title,
            date: entry.date,
            from: entry.lessonName,
            leftControl: trashBtn,
            rightControl: entry.statusText ? el("span", "unipa-ext-official-status", entry.statusText) : null,
            onOpen: () => openTaskItem(entry)
          });
        }
      },
      submitted: {
        visible: state.settings?.showSubmittedTab !== false,
        label: submittedList.length ? `提出済み (${submittedList.length})` : "提出済み",
        items: submittedList,
        empty: "提出済みの課題はありません。",
        buildRow: (entry) => createOfficialExtRow({
          signClass: "signPortal signPortalKadai signPortalLetterSpace unipa-kind-task",
          signText: "課題",
          title: entry.title,
          date: entry.date,
          from: entry.lessonName,
          rightControl: button("未提出に戻す", "unipa-text-button unipa-restore-btn", async () => {
            await namespace.submissionHandler.setSubmitted(entry, false);
            namespace.deadlineDashboard?.rescan?.();
          }),
          onOpen: () => openTaskItem(entry),
          extraRowClass: "is-submitted-entry"
        })
      },
      hidden: {
        visible: state.settings?.showHiddenTab !== false,
        label: hiddenList.length ? `非表示 (${hiddenList.length})` : "非表示",
        items: hiddenList,
        empty: "非表示にした項目はありません。掲示パネル左側のゴミ箱アイコンから追加できます。",
        buildRow: (entry) => {
          const restoreBtn = createTrashButton(entry.title, (item) => toggleHiddenItem(lastState || state, item, false), { restore: true });
          restoreBtn._unipaItemData = entry;
          const spec = signSpecForType(entry.type);
          return createOfficialExtRow({
            signClass: spec.signClass,
            signText: spec.signText,
            title: entry.title,
            date: entry.date,
            from: entry.lessonName,
            leftControl: restoreBtn,
            rightControl: button("元に戻す", "unipa-text-button unipa-restore-btn", () => toggleHiddenItem(lastState || state, entry, false))
          });
        }
      }
    };

    const shortcutAnchor = nav.querySelector('li[data-unipa-extension="portal-nav-shortcut"], li[data-unipa-extension="shortcut-tab"]');
    OFFICIAL_EXT_TAB_SPECS.forEach((spec) => {
      const cfg = configs[spec.key];
      let li = document.getElementById(spec.liId);
      let panel = document.getElementById(spec.panelId);
      if (!cfg.visible) {
        if (activeOfficialExtTab === spec.key) activeOfficialExtTab = null;
        li?.remove();
        panel?.remove();
        return;
      }
      if (!li) {
        li = el("li", "ui-state-default ui-corner-top");
        li.id = spec.liId;
        li.setAttribute("role", "tab");
        li.dataset.unipaExtension = spec.extKind;
        li.dataset.unipaExtKey = spec.key;
        const anchor = el("a", "", "");
        anchor.href = `#${spec.panelId}`;
        anchor.tabIndex = -1;
        li.append(anchor);
        if (shortcutAnchor) nav.insertBefore(li, shortcutAnchor);
        else nav.append(li);
      }
      const tabAnchor = li.querySelector("a");
      if (tabAnchor) ensurePortalTabIcon(tabAnchor, spec.key, cfg.label);

      if (!panel) {
        panel = el("div", "ui-tabs-panel ui-widget-content ui-corner-bottom unipa-ext-tab-panel");
        panel.id = spec.panelId;
        panel.setAttribute("role", "tabpanel");
        panel.dataset.unipaExtension = spec.extKind;
        panel.dataset.unipaExtPanel = spec.key;
        panelsWrap.append(panel);
      }
      const buildSig = cfg.items.length
        ? cfg.items.map((item) => `${item.id || item.title}:${item.lessonName || ""}:${item.date || ""}:${item.statusText || ""}:${item.type || ""}`).join("|")
        : `empty:${cfg.empty}`;
      if (spec.key === "lessonBulletins") {
        const searchId = (domSelectors.officialLessonBulletinSearch || "#unipa-official-lesson-bulletin-search").replace(/^#/, "");
        const fullSig = `${buildSig}#lb:${cfg.items.map((item) => `${item.isNew ? 1 : 0}:${item.source || ""}:${item.from || ""}`).join("|")}#c:${state?.settings?.courseColorCodingEnabled !== false ? 1 : 0}#hc:${hasKnownCourseSource ? 1 : 0}`;
        renderSearchableExtTabPanel({
          panel,
          state,
          cfg,
          searchId,
          placeholder: "履修授業の掲示を検索（科目名・タイトル・日付）",
          noMatchPrefix: "履修授業の掲示",
          queryValue: officialLessonBulletinQuery,
          onQueryChange: (q) => { officialLessonBulletinQuery = q; },
          getItems: visibleLessonBulletins,
          filterItems: filterLessonBulletins,
          fullSig
        });
      } else if (spec.key === "submitted") {
        const detailsSig = Object.entries(state?.assignmentDetails || {})
          .map(([key, detail]) => [
            key,
            detail?.updatedAt || detail?.submittedAt || "",
            detail?.detail || "",
            Array.isArray(detail?.attachmentNames) ? detail.attachmentNames.join(",") : ""
          ].join(":"))
          .join("|");
        const searchId = (domSelectors.officialSubmittedSearch || "#unipa-official-submitted-search").replace(/^#/, "");
        renderSearchableExtTabPanel({
          panel,
          state,
          cfg,
          searchId,
          placeholder: "提出済み課題を検索（課題名・科目・本文）",
          noMatchPrefix: "提出済み課題",
          queryValue: officialSubmittedQuery,
          onQueryChange: (q) => { officialSubmittedQuery = q; },
          getItems: submittedAssignmentItems,
          filterItems: (items, q, curState) => filterSubmittedEntries(items, q, curState?.assignmentDetails),
          fullSig: `${buildSig}#d${detailsSig}`
        });
      } else if (panel.dataset?.unipaTabSig !== buildSig) {
        panel.textContent = "";
        if (!cfg.items.length) {
          panel.append(el("div", "unipa-hidden-official-empty", cfg.empty));
        } else {
          const list = el("ul", "ui-datalist-data unipa-hidden-official-list");
          cfg.items.forEach((item) => list.append(cfg.buildRow(item)));
          panel.append(list);
        }
        if (panel.dataset) panel.dataset.unipaTabSig = buildSig;
      }
    });

    // 公式タブ（「重要」「期限あり」）にも統一感のあるアイコンを付与する
    Array.from(nav.children || []).forEach((li) => {
      if (li?.dataset?.unipaExtension) return;
      const anchor = li.querySelector?.("a");
      if (!anchor) return;
      const label = cleanDomText(anchor);
      if (label === "重要") ensurePortalTabIcon(anchor, "important");
      else if (label === "期限あり") ensurePortalTabIcon(anchor, "deadline");
    });

    activateOfficialExtPanel(tabsRoot, activeOfficialExtTab);
  }

  function cleanupOfficialPortal() {
    activeOfficialExtTab = null;
    officialLessonBulletinQuery = "";
    officialSubmittedQuery = "";
    dashboardSubmittedQuery = "";
    const tabsRoot = document.querySelector?.("#portalSupport .ui-tabs");
    if (tabsRoot) {
      activateOfficialExtPanel(tabsRoot, null);
    }
    OFFICIAL_EXT_TAB_SPECS.forEach((spec) => {
      document.getElementById(spec.liId)?.remove();
      document.getElementById(spec.panelId)?.remove();
    });
    document.getElementById(TEASER_ID)?.remove();
    document.getElementById("unipa-portal-date-badges")?.remove();
    document.querySelectorAll?.(".unipa-portal-date-row").forEach((node) => node.classList?.remove?.("unipa-portal-date-row"));
    document.querySelectorAll?.(".unipa-important-extra-row, .unipa-portal-tab-icon").forEach((node) => node.remove());
    document.querySelectorAll?.(".unipa-portal-tab-with-icon, .unipa-allday-row, .unipa-allday-empty").forEach((node) => {
      node.classList?.remove?.("unipa-portal-tab-with-icon", "unipa-allday-row", "unipa-allday-empty");
    });
    document.querySelectorAll?.(".unipa-completed-hidden, .unipa-item-completed, .unipa-user-hidden").forEach((node) => {
      node.classList?.remove?.("unipa-completed-hidden", "unipa-item-completed", "unipa-user-hidden");
      if (node.dataset?.unipaHiddenReason === "portal-support-empty") delete node.dataset.unipaHiddenReason;
      if (node.getAttribute?.("aria-hidden") === "true" && !node.classList?.contains?.("ui-tabs-panel")) {
        node.removeAttribute?.("aria-hidden");
      }
    });
    document.querySelectorAll?.("[data-unipa-extension='trash-btn']").forEach((node) => node.remove());
    dismissHiddenUndoToast();
  }

  function syncPortalVisuals(state, options = {}) {
    if (!state) return;
    lastState = state;
    if (lastTarget && options?.skipDashboard !== true) renderDashboard(state, lastTarget);
    try { renderPortalDateBadges(state); } catch (_error) {}
    try { injectImportantExtras(state); } catch (_error) {}
    try { enhanceOfficialPortal(state); } catch (_error) {}
    try { renderOfficialExtensionTabs(state); } catch (_error) {}
  }

  namespace.uiRenderer = {
    renderDashboard,
    injectImportantExtras,
    renderPortalDateBadges,
    enhanceOfficialPortal,
    renderOfficialExtensionTabs,
    cleanupOfficialPortal,
    syncPortalVisuals,
    getLastState: () => lastState,
    getHiddenMutationSeq: () => hiddenMutationSeq
  };
  globalThis.UnipaExt = namespace;
})();
