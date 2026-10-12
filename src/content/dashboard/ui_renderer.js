(function () {
  const namespace = globalThis.UnipaExt || {};
  let activeTab = "overview";
  let questionnaireFilter = "pending";
  let questionnaireSort = "due";
  let questionnaireShowHidden = false;
  let lastState = null;
  let lastTarget = null;
  let directNavigationLockedUntil = 0;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function button(text, className, handler) {
    const node = el("button", className, text);
    node.type = "button";
    node.addEventListener("click", handler);
    return node;
  }

  function actionGroup(...nodes) {
    const group = el("div", "unipa-action-group");
    nodes.filter(Boolean).forEach((node) => group.append(node));
    return group;
  }

  async function flipStoredMap(key, apply, state, stateKey) {
    const result = await chrome.storage.local.get(key);
    const map = result[key] || {};
    apply(map);
    await chrome.storage.local.set({ [key]: map });
    renderDashboard({ ...state, [stateKey]: map }, lastTarget);
  }

  function makeCardClickable(card, open) {
    if (typeof open !== "function") return card;
    card.tabIndex = 0;
    card.setAttribute("role", "button");
    card.addEventListener("click", (event) => {
      if (!event.target.closest("button")) open();
    });
    card.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        open();
      }
    });
    return card;
  }

  function announceNavigation(message, tone = "info") {
    const panel = document.getElementById(namespace.constants.PANEL_ID);
    if (!panel) return;
    let status = panel.querySelector(".unipa-navigation-status");
    if (!status) {
      status = el("div", "unipa-navigation-status");
      status.setAttribute("role", "status");
      panel.prepend(status);
    }
    status.className = `unipa-navigation-status is-${tone}`;
    status.textContent = message;
    clearTimeout(status._hideTimer);
    status._hideTimer = setTimeout(() => status.remove(), 4200);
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

  function routeButton(text, className, route, ariaLabel) {
    const node = button(text, className, (event) => navigateRoute(route, event.currentTarget));
    if (ariaLabel) node.setAttribute("aria-label", ariaLabel);
    return node;
  }

  // 資料DLの科目選択ダイアログ。時間割から候補を作り、現在科目を初期選択する。
  function openMaterialDialog(state) {
    document.getElementById("unipa-material-dialog")?.remove();
    const seen = new Set();
    const courses = [];
    (state.timetable || []).forEach((item) => {
      const title = String(item?.title || "").trim();
      if (!title || seen.has(title)) return;
      seen.add(title);
      courses.push(title);
    });
    const current = namespace.scanner?.getCourseContext?.() || "";
    const root = el("div", "unipa-material-dialog");
    root.id = "unipa-material-dialog";
    root.dataset.unipaExtension = "true";
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-label", "資料ダウンロードの科目選択");
    const body = el("div", "unipa-material-dialog__body");
    body.append(el("strong", "", "資料DLする科目"));
    body.append(el("p", "", "選択科目の授業資料を順に開き、添付ファイルをダウンロードします。同じタブで移動します。"));
    const list = el("div", "unipa-material-dialog__list");
    const boxes = courses.map((title) => {
      const label = el("label", "unipa-material-dialog__item");
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = current ? title === current : true;
      box.value = title;
      label.append(box, el("span", "", title));
      list.append(label);
      return box;
    });
    body.append(list);
    const actions = el("div", "unipa-material-dialog__actions");
    actions.append(button("全選択", "unipa-text-button", () => boxes.forEach((box) => { box.checked = true; })));
    actions.append(button("全解除", "unipa-text-button", () => boxes.forEach((box) => { box.checked = false; })));
    actions.append(button("閉じる", "unipa-text-button", () => root.remove()));
    actions.append(button("DL開始", "unipa-button is-primary", () => {
      const selected = boxes.filter((box) => box.checked).map((box) => box.value);
      if (!selected.length) return;
      root.remove();
      try {
        const result = namespace.updateWizard?.downloadMaterials?.(selected);
        if (result?.catch) result.catch((error) => console.error("[k-smappyon] material download failed", error));
      } catch (error) {
        console.error("[k-smappyon] material download failed", error);
      }
    }));
    body.append(actions);
    root.append(body);
    document.body.append(root);
  }


  function activateOfficialElement(element) {
    const now = Date.now();
    if (now < directNavigationLockedUntil) {
      announceNavigation("画面を移動中です。連続操作せず、そのままお待ちください。", "info");
      return false;
    }
    if (!element?.isConnected) return false;
    directNavigationLockedUntil = now + 3200;
    element.click();
    return true;
  }

  function formatUpdated(value) {
    if (!value) return "未取得";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "未取得";
    return new Intl.DateTimeFormat("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(date);
  }

  function getStatusClass(item) {
    const due = namespace.dateUtils.extractDueDate(item.date);
    if (!due) return "neutral";
    const diff = due.getTime() - Date.now();
    if (diff < 0 || diff <= 86400000) return "danger";
    if (diff <= 3 * 86400000) return "warning";
    return "info";
  }

  function hidden(state, item) {
    return Boolean(state.hiddenTasks?.[item.id]);
  }

  async function toggleHidden(state, item) {
    const key = namespace.constants.storageKeys.hiddenTasks;
    const result = await chrome.storage.local.get(key);
    const hiddenTasks = result[key] || {};
    if (hiddenTasks[item.id]) delete hiddenTasks[item.id];
    else hiddenTasks[item.id] = true;
    await chrome.storage.local.set({ [key]: hiddenTasks });
    renderDashboard({ ...state, hiddenTasks }, lastTarget);
  }

  function createEmpty(title, detail) {
    const box = el("div", "unipa-empty");
    box.append(el("strong", "", title), el("p", "", detail));
    return box;
  }

  function reminderLabel(state, item) {
    const custom = state.taskReminders?.[item.id];
    const enabled = state.settings?.deadlineNotificationsEnabled === true;
    const defaultHours = Number(state.settings?.deadlineNotificationHours) || 24;
    if (custom && Number(custom.hours) === 0) return "通知なし";
    const hours = custom ? Number(custom.hours) : (enabled ? defaultHours : 0);
    if (!Number.isFinite(hours) || hours <= 0) return "通知なし";
    const prefix = custom ? "" : "既定 ";
    if (hours >= 24 && hours % 24 === 0) return `${prefix}${hours / 24}日前`;
    return `${prefix}${hours}時間前`;
  }

  async function cycleReminder(state, item) {
    const key = namespace.constants.storageKeys.taskReminders;
    const sequence = ["default", 72, 24, 3, 1, 0];
    const result = await chrome.storage.local.get(key);
    const reminders = result[key] || {};
    const current = reminders[item.id] ? Number(reminders[item.id].hours) : "default";
    const index = sequence.findIndex((value) => value === current);
    const next = sequence[(Math.max(index, 0) + 1) % sequence.length];
    if (next === "default") delete reminders[item.id];
    else reminders[item.id] = { hours: next, title: item.title, updatedAt: new Date().toISOString() };
    await chrome.storage.local.set({ [key]: reminders });
    let settings = state.settings;
    if (Number(next) > 0 && !settings?.deadlineNotificationsEnabled) {
      settings = await namespace.storage.setSettings({ deadlineNotificationsEnabled: true });
      await namespace.storage.sendMessage({ type: namespace.constants.messages.settingsChanged });
    }
    renderDashboard({ ...state, taskReminders: reminders, settings }, lastTarget);
  }

  function createTaskCard(item, state, options = {}) {
    const card = el("article", `unipa-task-card tone-${getStatusClass(item)}`);
    card.dataset.deadlineId = item.id;
    const top = el("div", "unipa-task-card__top");
    const badges = el("div", "unipa-badges");
    badges.append(el("span", "unipa-badge", item.type || "課題"));
    if (!options.submitted) badges.append(el("span", `unipa-badge is-${getStatusClass(item)}`, namespace.dateUtils.formatRelative(item.date)));
    top.append(badges);

    if (!options.submitted) {
      const actions = actionGroup();
      const reminder = button(reminderLabel(state, item), "unipa-icon-button unipa-reminder-button", (event) => {
        event.stopPropagation();
        cycleReminder(state, item);
      });
      reminder.title = "クリックするたびに通知時刻を切り替えます";
      const hideButton = button(hidden(state, item) ? "再表示" : "非表示", "unipa-icon-button", (event) => {
        event.stopPropagation();
        toggleHidden(state, item);
      });
      hideButton.setAttribute("aria-label", `${item.title}を${hidden(state, item) ? "再表示" : "非表示"}`);
      actions.append(reminder, hideButton);
      top.append(actions);
    }

    const title = el("h4", "unipa-task-card__title", item.title);
    const meta = el("div", "unipa-task-card__meta");
    if (item.lessonName) meta.append(el("span", "", item.lessonName));
    if (item.date) meta.append(el("span", "", item.date));
    card.append(top, title, meta);
    if (state.settings?.courseColorCodingEnabled !== false && item.lessonName) {
      namespace.courseColors?.applyCourseColor(card, item.lessonName);
    }

    if (options.submitted) {
      card.append(button("未提出に戻す", "unipa-text-button", async () => {
        await namespace.submissionHandler.setSubmitted(item, false);
        namespace.deadlineDashboard.rescan();
      }));
      // 提出済みアイテムはキャッシュ由来で公式要素を持たないため、一覧へ遷移する。
      makeCardClickable(card, () => {
        if (item.type === "アンケート") navigateRoute("questionnaires");
        else navigateRoute("assignment");
      });
    } else {
      const open = () => {
        if (item.sourceElement?.isConnected) activateOfficialElement(item.sourceElement);
        else if (item.type === "アンケート") navigateRoute("questionnaires");
      };
      makeCardClickable(card, open);
    }
    return card;
  }

  function questionnaireHidden(state, item) {
    return Boolean(state.hiddenQuestionnaires?.[item.id]);
  }

  async function toggleQuestionnaireHidden(state, item) {
    const key = namespace.constants.storageKeys.hiddenQuestionnaires;
    await flipStoredMap(key, (map) => {
      if (map[item.id]) delete map[item.id];
      else map[item.id] = true;
    }, state, "hiddenQuestionnaires");
  }

  function createQuestionnaireCard(item, state) {
    const labels = { answered: "回答済み", unanswered: "未回答", in_progress: "回答中", closed: "受付終了", unknown: "状態不明" };
    const tone = item.status === "unanswered" ? "danger" : item.status === "in_progress" ? "warning" : item.status === "answered" ? "success" : "neutral";
    const isHidden = questionnaireHidden(state, item);
    const card = el("article", `unipa-row-card tone-${tone}${isHidden ? " is-user-hidden-item" : ""}`);
    const body = el("div", "unipa-row-card__body");
    body.append(el("h4", "", item.title));
    if (item.date) body.append(el("p", "", item.date));
    const actions = actionGroup(
      el("span", `unipa-status is-${tone}`, labels[item.status] || labels.unknown),
      button(isHidden ? "再表示" : "非表示", "unipa-icon-button", (event) => {
        event.stopPropagation();
        toggleQuestionnaireHidden(state, item);
      })
    );
    card.append(body, actions);

    const open = () => {
      if (item.sourceElement?.isConnected) activateOfficialElement(item.sourceElement);
      else {
        // 対応表ありは一覧を経由せず科目から直接回答を開く。不可時は一覧へ。
        const direct = namespace.updateWizard?.openAnswerDirect?.(item);
        if (direct?.then) direct.then((ok) => { if (!ok) navigateRoute("questionnaires"); }).catch(() => navigateRoute("questionnaires"));
        else if (!direct) navigateRoute("questionnaires");
      }
    };
    makeCardClickable(card, open);
    return card;
  }

  function isNoticeRead(state, item) {
    if (state.readNotices?.[item.id]) return true;
    if (state.settings?.bulletinReadEnabled === false) return false;
    // 一覧の行状態を優先する。「既読にする」表示=未読、「未読にする」表示=既読。
    if (item.unread === false) return true;
    return false;
  }

  function isNoticeLinkVisible(state, item) {
    return state.settings?.dashboardShowLinks !== false || item.type !== "リンク";
  }

  function visibleUnreadNotices(state) {
    return state.notices.filter((item) => !isNoticeRead(state, item) && isNoticeLinkVisible(state, item));
  }

  async function markNoticeRead(state, item, read = true) {
    const key = namespace.constants.storageKeys.bulletinReadItems;
    await flipStoredMap(key, (map) => {
      if (read) map[item.id] = new Date().toISOString();
      else delete map[item.id];
    }, state, "readNotices");
  }

  function createNoticeCard(item, state) {
    const isLink = item.type === "リンク";
    const tone = isLink ? "info" : item.type === "インフォメーション" ? "info" : "warning";
    const read = isNoticeRead(state, item);
    const card = el("article", `unipa-row-card tone-${tone}${read ? " is-read" : " is-unread"}`);
    const body = el("div", "unipa-row-card__body");
    body.append(el("h4", "", item.title));
    const detail = [item.from, item.date].filter(Boolean).join("／");
    if (detail) body.append(el("p", "", detail));
    const readEnabled = state.settings?.bulletinReadEnabled !== false;
    const actions = actionGroup(el("span", `unipa-status is-${read ? "neutral" : tone}`, readEnabled ? (read ? "既読" : "未読") : (item.type || "情報")));
    if (readEnabled) {
      actions.append(button(read ? "未読に戻す" : "既読", "unipa-icon-button", (event) => {
        event.stopPropagation();
        markNoticeRead(state, item, !read);
      }));
    }
    card.append(body, actions);
    if (item.sourceElement?.isConnected) {
      const open = async () => {
        const now = Date.now();
        if (now < directNavigationLockedUntil) {
          announceNavigation("画面を移動中です。連続操作せず、そのままお待ちください。", "info");
          return;
        }
        directNavigationLockedUntil = now + 3200;
        if (readEnabled && !read) await markNoticeRead(state, item, true);
        if (item.sourceElement?.isConnected) item.sourceElement.click();
      };
      makeCardClickable(card, open);
    }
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

  function accordionSection(title, content, options = {}) {
    const details = el("details", `unipa-dashboard-section unipa-accordion-section${options.full ? " is-full" : ""}${options.alert ? " is-alert" : ""}`);
    details.open = options.open !== false;
    const summary = el("summary", "unipa-accordion-summary");
    const titleWrap = el("span", "unipa-accordion-title", title);
    if (options.count !== undefined) titleWrap.append(el("span", "unipa-accordion-count", String(options.count)));
    summary.append(titleWrap, el("span", "unipa-accordion-chevron"));
    details.append(summary);
    const body = el("div", "unipa-accordion-body");
    if (options.action) body.append(sectionHeader("", options.action));
    body.append(content);
    details.append(body);
    return details;
  }

  function visibleTasks(state) {
    return state.deadlines.filter((item) => !hidden(state, item) && !namespace.dataProcessor?.isExpired?.(item));
  }

  function renderOverview(state) {
    const wrap = el("div", "unipa-dashboard-grid");
    const tasks = visibleTasks(state);
    const unanswered = state.questionnaires.filter((item) =>
      ["unanswered", "in_progress"].includes(item.status) && !questionnaireHidden(state, item)
    );
    const threshold = attendanceMinimumRate(state.settings);
    const attendanceRisks = state.attendance.filter((item) => item.managed && item.rateValue !== null && item.rateValue < threshold);

    if (state.settings?.dashboardShowTasks !== false) {
      const taskList = el("div", "unipa-card-list");
      tasks.slice(0, 4).forEach((item) => taskList.append(createTaskCard(item, state)));
      wrap.append(accordionSection("未提出課題", tasks.length ? taskList : createEmpty("未提出課題はありません", "期限切れ・提出済みの課題は自動的に除外されます。"), {
        count: tasks.length,
        alert: tasks.length > 0,
        action: button("すべて表示", "unipa-text-button", () => switchTab("tasks"))
      }));
    }

    if (state.settings?.dashboardShowQuestionnaires !== false) {
      const qList = el("div", "unipa-card-list compact");
      unanswered.slice(0, 4).forEach((item) => qList.append(createQuestionnaireCard(item, state)));
      wrap.append(accordionSection("未回答アンケート", unanswered.length ? qList : createEmpty("未回答なし、または未取得です", "アンケート一覧を一度開くと状態を保存できます。"), {
        count: unanswered.length,
        alert: unanswered.length > 0,
        action: routeButton("一覧を開く", "unipa-text-button", "questionnaires")
      }));
    }

    if (state.settings?.dashboardShowAttendance !== false) {
      const riskList = el("div", "unipa-card-list compact");
      attendanceRisks.slice(0, 4).forEach((item) => riskList.append(createAttendanceCard(item, state)));
      wrap.append(accordionSection("出席率の注意", attendanceRisks.length ? riskList : createEmpty("注意対象はありません", "出欠状況画面を一度開くと最新値を表示します。"), {
        count: attendanceRisks.length,
        alert: attendanceRisks.length > 0,
        action: routeButton("直接確認", "unipa-text-button", "attendance")
      }));
    }

    if (state.settings?.dashboardShowNotices !== false) {
      const noticeList = el("div", "unipa-card-list compact");
      const unreadNotices = visibleUnreadNotices(state);
      unreadNotices.slice(0, 3).forEach((item) => noticeList.append(createNoticeCard(item, state)));
      wrap.append(accordionSection("重要・お知らせ・リンク", unreadNotices.length ? noticeList : createEmpty("未読の情報はありません", "既読にした情報はここから消えます。一覧は「すべて表示」で確認できます。"), {
        count: unreadNotices.length,
        action: button("すべて表示", "unipa-text-button", () => switchTab("notices"))
      }));
    }

    if (!wrap.children.length) wrap.append(createEmpty("表示項目がありません", "拡張機能の設定からダッシュボード項目を有効にできます。"));
    return wrap;
  }

  function exportCsv(items, filename) {
    const rows = [["種別", "タイトル", "授業", "期限", "状態"]];
    items.forEach((item) => rows.push([item.type || "", item.title || "", item.lessonName || "", item.date || "", item.statusText || item.status || ""]));
    const csv = `\uFEFF${rows.map((row) => row.map(namespace.scheduleTools.csvEscape).join(",")).join("\r\n")}`;
    namespace.utils.downloadBlob(filename, new Blob([csv], { type: "text/csv;charset=utf-8" }));
  }

  function exportIcs(state) {
    namespace.utils.downloadBlob("unipa-deadlines.ics", new Blob([namespace.deadlineDashboard.exportDeadlinesToIcs(visibleTasks(state))], { type: "text/calendar;charset=utf-8" }));
  }

  function questionnaireItems(state) {
    let items = [...state.questionnaires];
    if (!questionnaireShowHidden) items = items.filter((item) => !questionnaireHidden(state, item));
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
    controls.append(
      button("未回答", `unipa-filter-button${questionnaireFilter === "pending" ? " is-active" : ""}`, () => { questionnaireFilter = "pending"; renderDashboard(lastState, lastTarget); }),
      button("すべて", `unipa-filter-button${questionnaireFilter === "all" ? " is-active" : ""}`, () => { questionnaireFilter = "all"; renderDashboard(lastState, lastTarget); }),
      button("期限順", `unipa-filter-button${questionnaireSort === "due" ? " is-active" : ""}`, () => { questionnaireSort = questionnaireSort === "due" ? "original" : "due"; renderDashboard(lastState, lastTarget); }),
      button(questionnaireShowHidden ? "非表示を除く" : "非表示も表示", `unipa-filter-button${questionnaireShowHidden ? " is-active" : ""}`, () => {
        questionnaireShowHidden = !questionnaireShowHidden;
        renderDashboard(lastState, lastTarget);
      })
    );
    return controls;
  }

  function createLearningRow(item, kind, settings) {
    const card = el("article", "unipa-row-card tone-info");
    const body = el("div", "unipa-row-card__body");
    body.append(el("h4", "", item.title));
    const values = Object.values(item.values || {}).filter(Boolean).slice(0, 4).join("／");
    if (values) body.append(el("p", "", values));
    card.append(body, el("span", "unipa-status is-info", kind));
    if (settings?.courseColorCodingEnabled !== false && item.title) {
      namespace.courseColors?.applyCourseColor(card, item.title);
    }
    return card;
  }

  function renderWeeklySchedule(state) {
    const schedule = namespace.scheduleTools?.parseEntries?.(state.timetable || []);
    if (!schedule?.hasData) return createEmpty("空きコマを計算できません", "時間割ページを一度開くと、曜日と時限から週間ビューを作成します。");

    const colorEnabled = state.settings?.courseColorCodingEnabled !== false;
    const outer = el("div", "unipa-weekly-schedule-wrap");
    const grid = el("div", "unipa-weekly-schedule");
    grid.append(el("div", "unipa-weekly-cell is-header", "時限"));
    schedule.days.forEach((day) => {
      const header = el("div", "unipa-weekly-cell is-header", day);
      if (colorEnabled) namespace.courseColors?.applyWeekdayColor(header, day);
      grid.append(header);
    });

    for (let period = 1; period <= schedule.maxPeriod; period += 1) {
      grid.append(el("div", "unipa-weekly-cell is-period", `${period}限`));
      schedule.days.forEach((day) => {
        const item = namespace.scheduleTools?.getCell?.(schedule, day, period);
        const cell = el("div", `unipa-weekly-cell${item?.occupied ? " is-occupied" : item?.free ? " is-free" : ""}`);
        if (item?.occupied) {
          item.courses.forEach((course, index) => cell.append(el(index ? "small" : "strong", "", course)));
          if (colorEnabled && item.courses[0] && namespace.courseColors?.applyCourseColor(cell, item.courses[0])) {
            cell.classList.remove("unipa-course-colored");
            cell.classList.add("unipa-course-colored--cell");
            const shade = namespace.courseColors?.weekdayShade(day, period);
            if (shade) cell.style.setProperty("--unipa-weekday-shade", shade);
          }
        } else if (item?.free) {
          cell.textContent = "空きコマ";
        }
        grid.append(cell);
      });
    }
    outer.append(grid);
    return outer;
  }

  function exportFreePeriodCsv(state) {
    const schedule = namespace.scheduleTools?.parseEntries?.(state.timetable || []);
    if (!schedule?.hasData) {
      announceNavigation("時間割情報が未取得です。先に時間割ページを開いてください。", "error");
      return;
    }
    namespace.utils.downloadBlob("unipa-weekly-schedule.csv", new Blob([namespace.scheduleTools.toCsv(schedule)], { type: "text/csv;charset=utf-8" }));
  }

  function renderLearning(state) {
    const wrap = el("div", "unipa-learning-grid");
    const timetableList = el("div", "unipa-card-list compact");
    state.timetable.slice(0, 12).forEach((item) => timetableList.append(createLearningRow(item, "時間割", state.settings)));
    wrap.append(accordionSection("時間割", state.timetable.length ? timetableList : createEmpty("時間割情報が未取得です", "時間割ページを一度開くと、このダッシュボードへ保存します。"), {
      count: state.timetable.length,
      action: routeButton("時間割を開く", "unipa-text-button", "timetable")
    }));

    wrap.append(accordionSection("空きコマ週間ビュー", renderWeeklySchedule(state), {
      count: namespace.scheduleTools?.parseEntries?.(state.timetable || [])?.free?.length || 0,
      action: button("表形式で出力", "unipa-text-button", () => exportFreePeriodCsv(state)),
      full: true
    }));

    const gradeList = el("div", "unipa-card-list compact");
    state.grades.slice(0, 16).forEach((item) => gradeList.append(createLearningRow(item, item.grade || "成績", state.settings)));
    wrap.append(accordionSection("成績", state.grades.length ? gradeList : createEmpty("成績情報が未取得です", "成績照会ページを一度開くと、このダッシュボードへ保存します。"), {
      count: state.grades.length,
      action: routeButton("成績を開く", "unipa-text-button", "grades")
    }));
    return wrap;
  }

  function renderTabContent(state) {
    if (activeTab === "overview") return renderOverview(state);
    if (activeTab === "learning") return renderLearning(state);
    const section = el("section", "unipa-dashboard-section is-full");
    const list = el("div", "unipa-card-list");

    if (activeTab === "tasks") {
      const items = visibleTasks(state);
      section.append(sectionHeader("未提出課題", actionGroup(button("予定表に出力", "unipa-text-button", () => exportIcs(state)), button("表形式で出力", "unipa-text-button", () => exportCsv(items, "unipa-assignments.csv")))));
      items.forEach((item) => list.append(createTaskCard(item, state)));
      section.append(items.length ? list : createEmpty("表示できる未提出課題がありません", "期限切れ・提出済みの課題は自動的に非表示になります。"));
    } else if (activeTab === "questionnaires") {
      const items = questionnaireItems(state);
      section.append(sectionHeader("アンケート", actionGroup(questionnaireControls(), button("表形式で出力", "unipa-text-button", () => exportCsv(items, "unipa-questionnaires.csv")), routeButton("一覧を開く", "unipa-text-button", "questionnaires"))));
      items.forEach((item) => list.append(createQuestionnaireCard(item, state)));
      section.append(items.length ? list : createEmpty("条件に合うアンケートがありません", "アンケート一覧を開くと最新状態を取得します。"));
    } else if (activeTab === "notices") {
      section.append(sectionHeader("重要・お知らせ・リンク"));
      const tabNotices = state.notices.filter((item) => isNoticeLinkVisible(state, item));
      tabNotices.forEach((item) => list.append(createNoticeCard(item, state)));
      section.append(tabNotices.length ? list : createEmpty("表示できる情報はありません", "ホーム画面のお知らせを表示します。"));
    } else if (activeTab === "attendance") {
      section.append(sectionHeader("出欠状況", routeButton("直接確認", "unipa-text-button", "attendance")));
      state.attendance.forEach((item) => list.append(createAttendanceCard(item, state)));
      section.append(state.attendance.length ? list : createEmpty("出欠情報が未取得です", "同じタブで出欠状況画面を開くとキャッシュされます。"));
    } else if (activeTab === "submitted") {
      section.append(sectionHeader("提出・回答済み"));
      const items = Object.values(state.submittedCache || {});
      items.forEach((item) => list.append(createTaskCard(item, state, { submitted: true })));
      section.append(items.length ? list : createEmpty("完了履歴はありません", "提出完了を検出するか、課題画面で手動登録すると表示されます。"));
    }
    return section;
  }

  function switchTab(tab) {
    activeTab = tab;
    if (lastState && lastTarget) renderDashboard(lastState, lastTarget);
  }

  function createMetric(value, label, tone, handler) {
    const metric = button("", `unipa-metric is-${tone}`, handler);
    metric.append(el("strong", "", String(value)), el("span", "", label));
    metric.setAttribute("aria-label", `${label} ${value}件の一覧を表示`);
    return metric;
  }

  async function toggleDashboardCollapsed(state) {
    const next = !Boolean(state.settings?.dashboardCollapsed);
    const settings = await namespace.storage.setSettings({ dashboardCollapsed: next });
    renderDashboard({ ...state, settings }, lastTarget);
  }

  const DASHBOARD_WIDTHS = { wide: "2560px" };

  function insertAtPortal(target, node, position) {
    if (!target || !node) return;
    if (position === "above") {
      const anchor = target.closest?.(".ui-tabs") || target;
      if (anchor.parentElement) anchor.insertAdjacentElement("beforebegin", node);
      else target.prepend(node);
      return;
    }
    if (target.id === "mainWrapBottomPortal") target.insertAdjacentElement("beforebegin", node);
    else {
      const tabs = target.closest?.(".ui-tabs");
      if (tabs && tabs.parentElement) tabs.insertAdjacentElement("afterend", node);
      else if (target.id.startsWith("funcForm:")) target.insertAdjacentElement("afterend", node);
      else target.prepend(node);
    }
  }

  function renderDashboard(state, target) {
    if (!target || !state) return;
    lastState = state;
    lastTarget = target;
    document.getElementById(namespace.constants.PANEL_ID)?.remove();
    if (state.settings?.dashboardEnabled === false) return;
    const collapsed = Boolean(state.settings?.dashboardCollapsed);
    const panel = el("section", `unipa-dashboard${collapsed ? " is-collapsed" : ""}`);
    panel.id = namespace.constants.PANEL_ID;
    panel.dataset.unipaExtension = "true";
    panel.setAttribute("aria-label", "学習ダッシュボード");

    const header = el("header", "unipa-dashboard__header");
    const titleGroup = el("div", "unipa-dashboard__title");
    const headingRow = el("div", "unipa-dashboard__heading-row");
    headingRow.append(el("h2", "", "学習ダッシュボード"));
    titleGroup.append(headingRow, el("p", "", `最終更新 ${formatUpdated(state.updatedAt)}`));
    const actions = el("div", "unipa-dashboard__actions");
    actions.append(button("更新案内", "unipa-button", () => {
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
    actions.append(routeButton("出欠", "unipa-button", "attendance"));
    actions.append(routeButton("時間割", "unipa-button", "timetable"));
    actions.append(routeButton("成績", "unipa-button", "grades"));
    actions.append(button("資料DL", "unipa-button", () => openMaterialDialog(state)));
    actions.append(button(collapsed ? "展開" : "折りたたむ", "unipa-button is-primary", () => toggleDashboardCollapsed(state)));
    header.append(titleGroup, actions);
    const tasks = visibleTasks(state);
    const unansweredCount = state.questionnaires.filter((item) => ["unanswered", "in_progress"].includes(item.status)).length;
    const threshold = attendanceMinimumRate(state.settings);
    const riskCount = state.attendance.filter((item) => item.managed && item.rateValue !== null && item.rateValue < threshold).length;
    const unreadCount = visibleUnreadNotices(state).length;
    const metrics = el("div", "unipa-metrics");
    if (state.settings?.dashboardShowTasks !== false) metrics.append(createMetric(tasks.length, "未提出", "blue", () => switchTab("tasks")));
    if (state.settings?.dashboardShowQuestionnaires !== false) metrics.append(createMetric(unansweredCount, "未回答", unansweredCount ? "red" : "green", () => switchTab("questionnaires")));
    if (state.settings?.dashboardShowAttendance !== false) metrics.append(createMetric(riskCount, "出席注意", riskCount ? "amber" : "green", () => switchTab("attendance")));
    if (state.settings?.dashboardShowNotices !== false) metrics.append(createMetric(unreadCount, "未読", unreadCount ? "red" : "slate", () => switchTab("notices")));

    const tabs = [["overview", "重要・期限あり"]];
    if (state.settings?.dashboardShowTasks !== false) tabs.push(["tasks", "課題"]);
    if (state.settings?.dashboardShowQuestionnaires !== false) tabs.push(["questionnaires", "アンケート"]);
    if (state.settings?.dashboardShowNotices !== false) tabs.push(["notices", "お知らせ"]);
    if (state.settings?.dashboardShowAttendance !== false) tabs.push(["attendance", "出欠"]);
    if (state.settings?.dashboardShowLearning !== false) tabs.push(["learning", "時間割・成績"]);
    if (state.settings?.dashboardShowSubmitted !== false) tabs.push(["submitted", "完了済み"]);
    if (!tabs.some(([value]) => value === activeTab)) activeTab = "overview";
    const nav = el("div", "unipa-dashboard__tabs");
    nav.setAttribute("role", "tablist");
    tabs.forEach(([value, label]) => {
      const tab = button(label, `unipa-tab${activeTab === value ? " is-active" : ""}`, () => switchTab(value));
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-selected", String(activeTab === value));
      nav.append(tab);
    });

    const widthMode = state.settings?.dashboardWidth || "standard";
    if (widthMode === "wide") panel.style.setProperty("--unipa-content-width", DASHBOARD_WIDTHS.wide);
    else panel.style.removeProperty("--unipa-content-width");
    panel.classList.toggle("is-compact", widthMode === "compact");
    const content = el("div", "unipa-dashboard__content");
    content.append(renderTabContent(state));
    panel.append(header);
    if (state.settings?.dashboardShowMetrics !== false && metrics.children.length) header.insertBefore(metrics, actions);
    panel.append(header, nav, content);
    insertAtPortal(target, panel, state.settings?.dashboardPosition);
  }

  namespace.uiRenderer = { renderDashboard, insertAtPortal };
  globalThis.UnipaExt = namespace;
})();
