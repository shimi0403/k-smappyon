(function () {
  "use strict";
  // メンテナンス停止中 (2:00-5:00 定期メンテ等) および操作無効画面での下書き作成支援。
  // 自動提出・自動再送は行わず、端末内に下書きを保存して復旧後の回答画面へ手動貼り付け/復元する。
  const namespace = globalThis.UnipaExt || {};
  const { sleep } = namespace.utils;
  const MAINT_PANEL_ID = "unipa-maintenance-draft-panel";
  const MAINT_KIND = "maintenance-item";

  let started = false;
  let config = {};
  let renderingMaintenance = false;
  let toastTimer = null;
  let pasteConfirmCleanup = null;
  const pendingTimers = new Set();
  const exhaustedPageKeys = new Set();

  function trackTimeout(fn, delay) {
    const id = window.setTimeout(() => {
      pendingTimers.delete(id);
      if (started) fn();
    }, delay);
    pendingTimers.add(id);
    return id;
  }

  function queueKey() {
    return (namespace.constants?.storageKeys?.outageQueue) || "unipa.outage.queue";
  }

  function isTargetPage() {
    const route = namespace.pageContext?.detectPageType?.() || "unknown";
    return route === "assignment" || route === "questionnaires";
  }

  function fieldValue(field) {
    if (field.matches?.("[contenteditable='true']")) return field.innerText || "";
    return field.value || "";
  }

  function pageKey() {
    return `${location.pathname}${location.search}::${document.title || ""}`;
  }

  async function readQueue() {
    try {
      const result = await namespace.storage.read(queueKey());
      const value = result[queueKey()];
      return Array.isArray(value) ? value : [];
    } catch (_error) {
      // 読取失敗を空配列と区別し、呼出側の全体上書きを止める
      return null;
    }
  }

  async function writeQueue(queue) {
    try {
      await namespace.storage.write({ [queueKey()]: (queue || []).slice(-20) });
    } catch (_error) {}
  }

  function isVisibleNode(node) {
    if (!node || node.nodeType !== 1) return false;
    if (node.hidden || node.getAttribute?.("aria-hidden") === "true") return false;
    if (node.classList?.contains?.("ui-hidden-container") || node.classList?.contains?.("ui-helper-hidden")) return false;
    if (node.style?.display === "none" || node.style?.visibility === "hidden") return false;
    if (typeof window.getComputedStyle === "function") {
      try {
        const style = window.getComputedStyle(node);
        if (style && (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0)) {
          return false;
        }
      } catch (_error) {}
    }
    return node.offsetParent !== null || node.style?.position === "fixed";
  }

  function hasNormalPortalOrCourseShell() {
    return Boolean(document.querySelector("#funcContent, .yobiContArea, .jugyoListArea, #menuForm, #portalSupport, #loginForm"));
  }

  function showToast(message) {
    let toast = document.getElementById("unipa-outage-draft-toast");
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "unipa-outage-draft-toast";
      toast.dataset.unipaExtension = "true";
      toast.setAttribute("role", "status");
      toast.setAttribute("aria-live", "polite");
      toast.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:2147483000;max-width:340px;padding:10px 14px;border-radius:8px;font-size:13px;font-weight:600;";
      document.body?.appendChild(toast);
    }
    toast.textContent = message;
    toast.style.display = "block";
    clearTimeout(toastTimer);
    pendingTimers.delete(toastTimer);
    toastTimer = trackTimeout(() => {
      toast.style.display = "none";
      toastTimer = null;
    }, 4000);
  }

  function isSessionOrLogoutErrorPage(bodyText) {
    if (document.getElementById("loginForm") || document.querySelector("input[type='password']")) return true;
    if (document.getElementById("unipa-session-timeout-banner")) return true;
    if (namespace.loginSessionHelper?.detectSessionTimeoutErrorPage?.(document, location)) return true;
    const text = String(bodyText || "");
    if (/タイムアウト|セッション.{0,16}(?:切れ|無効|終了)|自動的にログアウト|再ログイン|(?:再度|もう一度|改めて|はじめから|最初から)?ログイン(?:し直|しなお|をやり直|を行って|して(?:くだ|下さ|いただ))/.test(text)) {
      return true;
    }
    return false;
  }

  function isMaintenancePage() {
    if (hasNormalPortalOrCourseShell()) return false;
    if (/システム停止中/.test(document.title || "")) return true;
    const bodyText = String(document.body?.innerText || "");
    if (/サービス停止中|システム停止中|定期メンテナンス中|2:00[〜～~-]5:00\s*はサービス停止/.test(bodyText)) return true;
    return false;
  }

  const normalizeItemTitle = namespace.utils.normalizeKey;

  function isDeadEndErrorPage() {
    if (isMaintenancePage() || hasNormalPortalOrCourseShell()) return false;
    try {
      if ((namespace.pageContext?.detectPageType?.() || "unknown") !== "unknown") return false;
    } catch (_error) {}
    const bodyText = String(document.body?.innerText || "");
    if (!/この画面を閉じて/.test(bodyText)) return false;
    if (isSessionOrLogoutErrorPage(bodyText)) return false;
    if (document.querySelector("#funcContent textarea, #funcContent input[type='text'], #funcContent [contenteditable='true'], #funcContent input[type='radio'], #funcContent input[type='checkbox'], #funcContent select")) return false;
    return true;
  }

  function isAnswerPage() {
    return Boolean(document.querySelector(".enqHeaderTitle"));
  }

  function isRestoreTargetPage() {
    return isTargetPage() || isAnswerPage();
  }

  function restoredMarkKey(key) {
    return `unipa.outage.restored.${key}`;
  }

  function isMarkedRestored(key) {
    try {
      return sessionStorage.getItem(restoredMarkKey(key)) === "1";
    } catch (_error) {
      return false;
    }
  }

  function markRestored(key) {
    try {
      sessionStorage.setItem(restoredMarkKey(key), "1");
    } catch (_error) {}
  }

  function unmarkRestored(key) {
    try {
      sessionStorage.removeItem(restoredMarkKey(key));
    } catch (_error) {}
  }

  function draftMarkKey(draft) {
    return draft.key || draft.itemId;
  }

  function textFieldValues() {
    return Array.from(document.querySelectorAll(
      "#funcContent textarea, #funcContent input[type='text'], #funcContent [contenteditable='true']"
    )).map((field) => String(fieldValue(field) || ""));
  }

  function readMaintenanceDrafts(queue) {
    return (queue || []).filter((item) => item?.kind === MAINT_KIND);
  }

  function draftKey(itemId, questionIndex) {
    return questionIndex === undefined || questionIndex < 0 ? itemId : `${itemId}#${questionIndex}`;
  }

  async function saveMaintenanceDraft(item, questionIndex, text) {
    const queue = await readQueue();
    if (queue === null) return;
    const trimmed = String(text || "");
    const key = draftKey(item.itemId, questionIndex);
    const question = questionIndex >= 0 ? (item.questions?.[questionIndex] || null) : null;
    const next = queue.filter((entry) => !(entry?.kind === MAINT_KIND && (entry.key || entry.itemId) === key));
    if (trimmed.trim()) {
      next.push({
        kind: MAINT_KIND,
        key,
        itemId: item.itemId,
        questionIndex: questionIndex >= 0 ? questionIndex : -1,
        question: question?.text || "",
        fieldKey: question?.fieldKey || "",
        fieldIndex: Number.isFinite(question?.fieldIndex) ? question.fieldIndex : -1,
        type: item.type,
        title: item.title,
        lessonName: item.lessonName || "",
        date: item.date || "",
        text: trimmed,
        updatedAt: new Date().toISOString()
      });
    }
    await writeQueue(next);
  }

  async function removeMaintenanceDrafts(predicate) {
    const queue = await readQueue();
    if (queue === null) return;
    const drafts = readMaintenanceDrafts(queue);
    if (!drafts.length) return;
    const next = queue.filter((entry) => entry?.kind !== MAINT_KIND || !predicate(entry));
    if (next.length !== queue.length) await writeQueue(next);
  }

  function findDetailForDeadline(entry, details) {
    if (!entry || !details || typeof details !== "object") return null;
    if (details[entry.id]) return details[entry.id];
    const wantTitle = normalizeItemTitle(entry.title);
    const wantCourse = normalizeItemTitle(entry.lessonName);
    if (!wantTitle) return null;
    return Object.values(details).find((d) => {
      if (!d || normalizeItemTitle(d.title) !== wantTitle) return false;
      const dc = normalizeItemTitle(d.lessonName);
      if (wantCourse && dc && wantCourse !== dc && !dc.includes(wantCourse) && !wantCourse.includes(dc)) return false;
      return true;
    }) || null;
  }

  async function readMaintenanceTargets() {
    const keys = namespace.constants?.storageKeys || {};
    const result = await namespace.storage.read([keys.deadlineEntries, keys.questionnaireEntries, keys.assignmentDetails, keys.submittedCache]);
    const deadlines = namespace.utils.normalizeStoredList(result[keys.deadlineEntries]);
    const questionnaires = namespace.utils.normalizeStoredList(result[keys.questionnaireEntries]);
    const details = result[keys.assignmentDetails] || {};
    const submitted = result[keys.submittedCache] || {};
    const items = [];
    deadlines.forEach((entry) => {
      if (!entry?.title || entry.type !== "課題" || submitted[entry.id]) return;
      const detailInfo = findDetailForDeadline(entry, details);
      items.push({
        itemId: entry.id,
        type: "課題",
        title: entry.title,
        group: detailInfo?.group || "",
        lessonName: entry.lessonName || detailInfo?.lessonName || "",
        date: entry.date || detailInfo?.date || "",
        detail: detailInfo?.detail || "",
        method: detailInfo?.method || "",
        minChars: Number.isFinite(detailInfo?.minChars) ? detailInfo.minChars : null,
        maxChars: Number.isFinite(detailInfo?.maxChars) ? detailInfo.maxChars : null,
        hasAttachment: Boolean(detailInfo?.hasAttachment),
        attachmentNames: Array.isArray(detailInfo?.attachmentNames) ? detailInfo.attachmentNames : [],
        requiresFile: detailInfo?.requiresFile === true
      });
    });
    questionnaires.forEach((entry) => {
      if (!entry?.title || !["unanswered", "in_progress"].includes(entry.status) || submitted[entry.id]) return;
      items.push({
        itemId: entry.id,
        type: "アンケート",
        title: entry.title,
        lessonName: entry.lessonName || entry.inferredCourse || "",
        date: entry.date || "",
        requiresFile: false,
        basis: entry.inferBasis || "",
        questions: Array.isArray(entry.questions) ? entry.questions : []
      });
    });
    return items;
  }

  function emptyTextFields() {
    return Array.from(document.querySelectorAll(
      "#funcContent textarea, #funcContent input[type='text'], #funcContent [contenteditable='true']"
    )).filter((field) => !field.disabled && !field.readOnly && !String(fieldValue(field) || "").trim());
  }

  function fillField(field, text) {
    if (field.matches?.("[contenteditable='true']")) field.innerText = text;
    else field.value = text;
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function pageItemIdentity() {
    const route = namespace.pageContext?.detectPageType?.() || "unknown";
    if (route === "assignment") {
      const detail = namespace.scanner?.scanAssignmentDetailPage?.();
      if (detail) return { id: detail.id, title: detail.title, lessonName: detail.lessonName || "", route };
    }
    if (route === "questionnaires" || isAnswerPage()) {
      const header = document.querySelector(".enqHeaderTitle");
      const title = header ? String(header.textContent || "").replace(/[\s　]+/g, " ").trim() : String(document.title || "");
      if (title) return { id: "", title, lessonName: "", route: "questionnaires" };
    }
    return null;
  }

  function matchMaintenanceDraft(drafts, identity) {
    if (!identity) return null;
    const wantTitle = normalizeItemTitle(identity.title);
    const exact = identity.id && drafts.find((draft) => draft.itemId === identity.id);
    if (exact) return exact;
    const byTitle = drafts.find((draft) => {
      if (normalizeItemTitle(draft.title) !== wantTitle) return false;
      if (draft.lessonName && identity.lessonName && normalizeItemTitle(draft.lessonName) !== normalizeItemTitle(identity.lessonName)) return false;
      return true;
    });
    if (byTitle) return byTitle;
    if (wantTitle.length >= 8) {
      return drafts.find((draft) => {
        const has = normalizeItemTitle(draft.title);
        return has.length >= 8 && (has.includes(wantTitle) || wantTitle.includes(has));
      }) || null;
    }
    return null;
  }

  function removePasteButtons(itemId) {
    document.querySelectorAll(`[data-unipa-paste="${CSS.escape(itemId)}"]`).forEach((node) => node.remove());
  }

  function showPasteConfirm(draft, field) {
    if (document.getElementById("unipa-outage-paste-confirm")) return;
    const previouslyFocused = document.activeElement;
    const overlay = document.createElement("div");
    overlay.id = "unipa-outage-paste-confirm";
    overlay.dataset.unipaExtension = "true";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "メンテナンス中の下書きを貼り付け確認");
    overlay.className = "unipa-outage-overlay";
    const box = document.createElement("div");
    box.className = "unipa-outage-dialog";
    const title = document.createElement("p");
    title.className = "unipa-outage-dialog-title";
    title.textContent = "メンテナンス中の下書きを貼り付けますか";
    const body = document.createElement("p");
    body.className = "unipa-outage-dialog-body";
    body.textContent = `「${draft.title || "無題"}」の内容は以下の通りです。`;
    const area = document.createElement("textarea");
    area.readOnly = true;
    area.setAttribute("aria-label", "貼り付ける下書きの内容");
    area.value = draft.text || "";
    area.className = "unipa-outage-dialog-field";
    const actions = document.createElement("div");
    actions.className = "unipa-outage-dialog-actions";
    const okButton = document.createElement("button");
    okButton.type = "button";
    okButton.className = "unipa-outage-button is-primary";
    okButton.textContent = "貼り付ける";
    const cancelButton = document.createElement("button");
    cancelButton.type = "button";
    cancelButton.className = "unipa-outage-button";
    cancelButton.textContent = "キャンセル";
    const onKeydown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        closeConfirm();
      }
    };
    const closeConfirm = ({ restoreFocus = true, fallbackFocus = null } = {}) => {
      document.removeEventListener("keydown", onKeydown, true);
      overlay.remove();
      pasteConfirmCleanup = null;
      if (restoreFocus) {
        const target = previouslyFocused?.isConnected ? previouslyFocused : fallbackFocus;
        target?.focus?.();
      }
    };
    pasteConfirmCleanup = closeConfirm;
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay) closeConfirm();
    });
    okButton.addEventListener("click", () => {
      if (!document.contains(field) || String(fieldValue(field) || "").trim()) {
        closeConfirm();
        showToast("欄が使用中のため貼り付けませんでした");
        return;
      }
      fillField(field, draft.text || "");
      markRestored(draftMarkKey(draft));
      removePasteButtons(draft.itemId);
      closeConfirm({ restoreFocus: true, fallbackFocus: field });
      showToast("下書きを貼り付けました。内容を確認して手動で提出してください。");
    });
    cancelButton.addEventListener("click", () => closeConfirm());
    actions.append(cancelButton, okButton);
    box.append(title, body, area, actions);
    overlay.append(box);
    document.body?.appendChild(overlay);
    document.addEventListener("keydown", onKeydown, true);
    okButton.focus();
  }

  function renderPasteButtons(draft) {
    if (isMarkedRestored(draftMarkKey(draft))) return;
    emptyTextFields().forEach((field) => {
      if (field.nextElementSibling?.dataset?.unipaPaste === draft.itemId) return;
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.unipaPaste = draft.itemId;
      button.dataset.unipaExtension = "true";
      button.className = "unipa-button unipa-outage-paste";
      button.textContent = "下書きを貼り付け";
      button.addEventListener("click", () => {
        showPasteConfirm(draft, field);
      });
      field.after(button);
    });
  }

  async function tryRestoreMaintenanceDraft(attempt = 1) {
    if (!started || config.outageAutoSubmitEnabled === false || isMaintenancePage() || !isRestoreTargetPage()) return;
    if (attempt === 1 && exhaustedPageKeys.has(pageKey())) return;
    const queue = await readQueue();
    if (queue === null) return;
    const drafts = readMaintenanceDrafts(queue);
    drafts.filter((draft) => isMarkedRestored(draftMarkKey(draft))).forEach((draft) => {
      if (!textFieldValues().some((value) => value === String(draft.text || ""))) {
        unmarkRestored(draftMarkKey(draft));
      }
    });
    const pending = drafts.filter((draft) => !isMarkedRestored(draftMarkKey(draft)));
    if (!pending.length) return;
    const identity = pageItemIdentity();
    const draft = matchMaintenanceDraft(pending, identity);
    if (!draft) {
      if (attempt < 3) trackTimeout(() => tryRestoreMaintenanceDraft(attempt + 1).catch(() => {}), 5000);
      else exhaustedPageKeys.add(pageKey());
      return;
    }
    const itemDrafts = pending.filter((entry) => entry.itemId === draft.itemId);
    const textFieldsNow = Array.from(document.querySelectorAll(
      "#funcContent textarea, #funcContent input[type='text'], #funcContent [contenteditable='true']"
    ));
    const locateField = (entry) => {
      const byKey = (entry.fieldKey && (document.getElementById(entry.fieldKey) ||
        document.querySelector(`[name="${CSS.escape(entry.fieldKey)}"]`))) || null;
      if (byKey && !byKey.disabled && !byKey.readOnly) return byKey;
      const byIndex = Number.isFinite(entry.fieldIndex) && entry.fieldIndex >= 0 ? textFieldsNow[entry.fieldIndex] : null;
      return (byIndex && !byIndex.disabled && !byIndex.readOnly) ? byIndex : null;
    };
    let exactFilled = 0;
    itemDrafts.filter((entry) => entry.fieldKey || entry.fieldIndex >= 0).forEach((entry) => {
      const field = locateField(entry);
      if (!field || String(fieldValue(field) || "").trim()) return;
      fillField(field, entry.text || "");
      markRestored(draftMarkKey(entry));
      exactFilled += 1;
    });
    if (exactFilled) {
      removePasteButtons(draft.itemId);
      showToast(`メンテナンス中の下書きを${exactFilled}件復元しました。内容を確認して手動で提出してください。`);
      return;
    }
    const legacy = itemDrafts.find((entry) => !entry.fieldKey && !(entry.fieldIndex >= 0));
    if (!legacy) return;
    renderPasteButtons(legacy);
    [5000, 10000].forEach((delay) => {
      trackTimeout(() => {
        if (!started || isMarkedRestored(draftMarkKey(legacy))) return;
        renderPasteButtons(legacy);
      }, delay);
    });
    const empties = emptyTextFields();
    if (empties.length === 1) {
      const first = empties[0];
      await sleep(4000);
      if (!started) return;
      const again = emptyTextFields();
      if (again.length !== 1 || again[0] !== first) return;
      markRestored(draftMarkKey(legacy));
      fillField(first, legacy.text || "");
      removePasteButtons(legacy.itemId);
      showToast("メンテナンス中の下書きを復元しました。内容を確認して手動で提出してください。");
    }
  }

  async function renderMaintenancePanel() {
    const maint = isMaintenancePage();
    const deadEnd = !maint && isDeadEndErrorPage();
    if (!started || config.outageAutoSubmitEnabled === false || (!maint && !deadEnd)) {
      document.getElementById(MAINT_PANEL_ID)?.remove();
      return;
    }
    if (renderingMaintenance || document.getElementById(MAINT_PANEL_ID)) return;
    renderingMaintenance = true;
    let items = [];
    let queue = [];
    try {
      try {
        items = await readMaintenanceTargets();
      } catch (_error) {
        items = [];
      }
      queue = (await readQueue().catch(() => null)) || [];
      if (!started || document.getElementById(MAINT_PANEL_ID)) return;
    } finally {
      renderingMaintenance = false;
    }
    const drafts = readMaintenanceDrafts(queue);
    const draftByKey = new Map(drafts.map((draft) => [draft.key || draft.itemId, draft]));

    function formatCount(count, item) {
      const base = `入力：${count}文字`;
      if (item?.maxChars) return `${base}（最小${item.minChars || 0}〜最大${item.maxChars}文字 / ${Math.round((count / item.maxChars) * 100)}%）`;
      if (item?.minChars) return `${base}（最小${item.minChars}文字）`;
      return base;
    }

    function countStateClass(count, item) {
      if (item?.maxChars && count > item.maxChars) return "is-error";
      if (item?.minChars && count > 0 && count < item.minChars) return "is-warning";
      if ((item?.minChars && count >= item.minChars) || (!item?.minChars && item?.maxChars && count > 0)) return "is-ok";
      return "";
    }

    function memoArea(item, questionIndex, questionText, placeholder) {
      const key = draftKey(item.itemId, questionIndex);
      const area = document.createElement("textarea");
      area.className = "unipa-outage-area";
      area.dataset.draftKey = key;
      area.placeholder = placeholder || "ここに回答内容を入力（端末に自動保存）";
      area.value = draftByKey.get(key)?.text || "";
      const counter = document.createElement("div");
      counter.className = "unipa-outage-charcount";
      const refreshCounter = () => {
        const count = namespace.utils?.countCharacters?.(area.value) ?? Array.from(String(area.value || "").trim()).length;
        counter.textContent = formatCount(count, questionIndex >= 0 ? null : item);
        const cls = questionIndex >= 0 ? "" : countStateClass(count, item);
        counter.className = cls ? `unipa-outage-charcount ${cls}` : "unipa-outage-charcount";
      };
      refreshCounter();
      const status = document.createElement("p");
      status.className = "unipa-outage-status";
      if (area.value) status.textContent = "保存済み";
      let timer = null;
      area.addEventListener("input", () => {
        refreshCounter();
        status.textContent = "保存中…";
        status.className = "unipa-outage-status is-pending";
        clearTimeout(timer);
        timer = setTimeout(() => {
          saveMaintenanceDraft(item, questionIndex, area.value).then(() => {
            status.textContent = area.value.trim() ? "保存済み" : "";
            status.className = "unipa-outage-status";
          }).catch(() => {
            status.textContent = "保存失敗";
            status.className = "unipa-outage-status is-failed";
          });
        }, 800);
      });
      const removeButton = document.createElement("button");
      removeButton.type = "button";
      removeButton.className = "unipa-outage-remove";
      removeButton.textContent = "下書きを削除";
      removeButton.addEventListener("click", () => {
        clearTimeout(timer);
        timer = null;
        removeMaintenanceDrafts((draft) => (draft.key || draft.itemId) === key).then(() => {
          area.value = "";
          refreshCounter();
          status.textContent = "";
          status.className = "unipa-outage-status";
        }).catch(() => null);
      });
      const footer = document.createElement("div");
      footer.className = "unipa-outage-memo-footer";
      footer.append(counter, status, removeButton);
      const wrap = document.createElement("div");
      wrap.className = "unipa-outage-memo";
      if (questionText) {
        const question = document.createElement("p");
        question.className = "unipa-outage-question";
        question.textContent = questionText;
        wrap.append(question);
      }
      wrap.append(area, footer);
      return wrap;
    }

    function gridRow(labelText, valueNodeOrText) {
      const tr = document.createElement("tr");
      const th = document.createElement("th");
      th.textContent = labelText;
      const td = document.createElement("td");
      if (typeof valueNodeOrText === "string") td.textContent = valueNodeOrText;
      else if (valueNodeOrText) td.append(valueNodeOrText);
      tr.append(th, td);
      return tr;
    }

    const panel = document.createElement("section");
    panel.id = MAINT_PANEL_ID;
    panel.dataset.unipaExtension = "true";
    const headRow = document.createElement("div");
    headRow.className = "unipa-outage-header-row";
    const heading = document.createElement("h2");
    heading.className = "unipa-outage-heading";
    heading.textContent = deadEnd ? "操作無効画面の下書きメモ" : "メンテナンス中の下書きメモ";
    headRow.append(heading);
    if (deadEnd) {
      const recoverBtn = document.createElement("button");
      recoverBtn.type = "button";
      recoverBtn.className = "unipa-outage-recover-btn";
      recoverBtn.textContent = "ポータルTOPへ戻る";
      recoverBtn.addEventListener("click", () => {
        location.href = `${location.origin}/uprx/`;
      });
      headRow.append(recoverBtn);
    }
    const intro = document.createElement("p");
    intro.className = "unipa-outage-intro";
    intro.textContent = deadEnd
      ? "この画面は操作できませんが、入力内容は端末に自動保存され、課題・回答画面を開くと手動貼り付け／復元できます（自動提出は行いません）。"
      : "サービス停止中は直接提出できないため、ここでの入力を端末へ自動保存し、再開・ログイン後の課題画面で手動貼り付け／復元できます（自動提出は行いません）。";
    panel.append(headRow, intro);
    if (!items.length) {
      const empty = document.createElement("p");
      empty.className = "unipa-outage-empty";
      empty.textContent = "保存済みの未提出課題・未回答アンケートデータがありません。事前に各画面を開いて一覧を読み込んでください。";
      panel.append(empty);
    }
    items.forEach((item) => {
      const block = document.createElement("div");
      block.className = "unipa-outage-item";
      const title = document.createElement("p");
      title.className = "unipa-outage-item-title";
      title.textContent = `【${item.type}】${item.title}`;
      const meta = document.createElement("p");
      meta.className = "unipa-outage-meta";
      meta.textContent = [item.lessonName, item.date, item.requiresFile ? "ファイル提出あり（要手動添付）" : "", item.basis ? `推定：${item.basis}` : ""].filter(Boolean).join(" / ");
      block.append(title, meta);

      if (item.type === "課題") {
        const grid = document.createElement("table");
        grid.className = "unipa-outage-grid";
        const tbody = document.createElement("tbody");
        if (item.group) tbody.append(gridRow("課題グループ", item.group));
        tbody.append(gridRow("課題内容", item.detail || "（事前開覧された本文はありません）"));
        const attachSpan = document.createElement("span");
        if (item.attachmentNames?.length) {
          item.attachmentNames.forEach((name) => {
            const chip = document.createElement("span");
            chip.className = "unipa-outage-attach-chip";
            chip.textContent = name;
            attachSpan.append(chip);
          });
        } else if (item.hasAttachment) {
          attachSpan.textContent = "添付ファイルあり（停止中はサーバーから新規閲覧不可／事前確認でファイル名記録可）";
        } else {
          attachSpan.textContent = "なし";
        }
        tbody.append(gridRow("添付ファイル", attachSpan));
        if (item.method) tbody.append(gridRow("課題提出方法", item.method));
        grid.append(tbody);
        block.append(grid);
      }

      const questions = item.type === "アンケート" && Array.isArray(item.questions) ? item.questions : [];
      if (questions.length) {
        const note = document.createElement("p");
        note.className = "unipa-outage-note";
        note.textContent = `設問 ${questions.length}件（回答画面の取得分）。設問ごとに入力してください。`;
        block.append(note);
        questions.forEach((question, index) => {
          block.append(memoArea(item, index, `Q${index + 1}. ${String(question?.text || "").slice(0, 100)}`));
        });
      } else {
        block.append(memoArea(item, -1, ""));
      }
      panel.append(block);
    });
    document.body?.append(panel);
  }

  function start(settings) {
    config = { ...(settings || {}) };
    if (started) {
      renderMaintenancePanel().catch(() => {});
      return;
    }
    if (window.top !== window) return;
    if (config.outageAutoSubmitEnabled === false) return;
    started = true;
    if (isMaintenancePage() || isDeadEndErrorPage()) renderMaintenancePanel().catch(() => {});
    else trackTimeout(() => tryRestoreMaintenanceDraft().catch(() => {}), 3000);
  }

  function stop() {
    started = false;
    pendingTimers.forEach((id) => clearTimeout(id));
    pendingTimers.clear();
    toastTimer = null;
    pasteConfirmCleanup?.({ restoreFocus: false });
    exhaustedPageKeys.clear();
    document.getElementById(MAINT_PANEL_ID)?.remove();
    document.getElementById("unipa-outage-draft-toast")?.remove();
    document.getElementById("unipa-outage-paste-confirm")?.remove();
    document.querySelectorAll("[data-unipa-paste]")?.forEach((node) => node.remove());
  }

  namespace.outageDrafts = {
    start,
    stop,
    _helpers: {
      isVisibleNode,
      isMaintenancePage,
      isDeadEndErrorPage,
      isSessionOrLogoutErrorPage,
      readQueue,
      saveMaintenanceDraft
    }
  };
  globalThis.UnipaExt = namespace;
})();
