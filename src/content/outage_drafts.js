(function () {
  "use strict";
  // 停止中 (2:00-5:00 定期メンテ等) のテキスト回答支援:
  // キャッシュ表示は既存機能のまま、入力内容を下書き保存し、復旧後に自動提出する。
  // ファイル添付のある課題は対象外。同一ページ継続が前提 (再読み込みでファイル選択は復元不可のため)。
  const namespace = globalThis.UnipaExt || {};
  const { sleep } = namespace.utils;
  const DRAFT_INTERVAL_MS = 30000;
  const POLL_INTERVAL_MS = 60000;
  const SUBMIT_LABELS = ["一時保存", "保存", "提出", "回答", "送信", "登録"];
  const BANNER_ID = "unipa-outage-draft-banner";
  const MAINT_PANEL_ID = "unipa-maintenance-draft-panel";
  const MAINT_KIND = "maintenance-item";

  let started = false;
  let config = {};
  let draftTimer = null;
  let pollTimer = null;
  let inFlight = false;
  let failureHookInstalled = false;
  let renderingMaintenance = false;
  let confirmResolver = null;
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

  // 停止中とみなす条件: 設定ON かつ (定期メンテ時間帯 または 直近の提出失敗記録あり)
  function failureRecorded() {
    try {
      const at = Number(sessionStorage.getItem("unipa.outage.failedAt") || 0);
      return Date.now() - at < 6 * 60 * 60 * 1000;
    } catch (_error) {
      return false;
    }
  }

  function isOutage() {
    if (!started || config.outageAutoSubmitEnabled === false) return false;
    if (namespace.utils?.isJstMaintenanceWindow?.()) return true;
    return failureRecorded();
  }

  function trackFailure() {
    try {
      sessionStorage.setItem("unipa.outage.failedAt", String(Date.now()));
    } catch (_error) {}
  }

  function hasFileField() {
    return Boolean(document.querySelector("input[type='file']"));
  }

  function fieldKey(field, index) {
    return field.id || field.name || `${field.tagName.toLowerCase()}:${index}`;
  }

  function fieldValue(field) {
    if (field.matches?.("[contenteditable='true']")) return field.innerText || "";
    return field.value || "";
  }

  function collectTextFields() {
    const fields = [];
    document.querySelectorAll(
      "#funcContent textarea, #funcContent input[type='text'], #funcContent input[type='search'], " +
      "#funcContent input[type='email'], #funcContent input[type='number'], #funcContent input[type='tel'], " +
      "#funcContent input[type='url'], #funcContent [contenteditable='true']"
    ).forEach((field, index) => {
      if (field.disabled || field.readOnly || field.closest?.("[data-unipa-extension]")) return;
      fields.push({ key: fieldKey(field, index), value: fieldValue(field) });
    });
    return fields;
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
      // 読取失敗を空キューと区別する (呼出側が全体上書きを止めるため)
      return null;
    }
  }

  async function writeQueue(queue) {
    try {
      await namespace.storage.write({ [queueKey()]: queue });
    } catch (_error) {}
  }

  async function saveDraft() {
    // 回答画面は route=unknown のため isTargetPage() では拾えない。復元対象を保存対象とする
    if (!started || !isRestoreTargetPage()) return;
    const fields = collectTextFields();
    if (!fields.some((field) => String(field.value || "").trim())) return;
    const queue = await readQueue();
    if (queue === null) return;
    const key = pageKey();
    const prev = queue.find((item) => item.pageKey === key);
    const entry = {
      pageKey: key,
      url: location.href,
      title: document.title || "",
      route: namespace.pageContext?.detectPageType?.() || "unknown",
      fields,
      autoSubmit: !hasFileField(),
      confirmed: prev?.confirmed === true,
      declined: prev?.declined === true,
      updatedAt: new Date().toISOString()
    };
    const next = queue.filter((item) => item.pageKey !== key);
    next.push(entry);
    await writeQueue(next);
    showBanner(entry.autoSubmit);
  }

  function ensureBanner() {
    let banner = document.getElementById(BANNER_ID);
    if (banner) return banner;
    banner = document.createElement("div");
    banner.id = BANNER_ID;
    banner.dataset.unipaExtension = "true";
    banner.setAttribute("role", "status");
    const target = document.querySelector("#funcContent") || document.body;
    target?.prepend(banner);
    return banner;
  }

  function showBanner(autoSubmit) {
    if (!isOutage()) {
      document.getElementById(BANNER_ID)?.remove();
      return;
    }
    const banner = ensureBanner();
    banner.textContent = autoSubmit
      ? "停止中：下書きを保存しました。復旧後に自動提出します。"
      : "停止中：下書きを保存しました（ファイル提出ありのため自動提出はしません）。";
  }

  function hideBanner() {
    document.getElementById(BANNER_ID)?.remove();
  }

  function findSubmitButton() {
    const buttons = Array.from(document.querySelectorAll("#funcContent button, #funcContent input[type='button'], #funcContent input[type='submit']"));
    return buttons.find((button) => {
      if (button.disabled || button.offsetParent === null) return false;
      const text = String(button.innerText || button.textContent || button.value || "").trim();
      return SUBMIT_LABELS.some((label) => text === label || text.startsWith(label));
    }) || null;
  }

  function restoreFields(entry) {
    const all = Array.from(document.querySelectorAll(
      "#funcContent textarea, #funcContent input[type='text'], #funcContent input[type='search'], " +
      "#funcContent input[type='email'], #funcContent input[type='number'], #funcContent input[type='tel'], " +
      "#funcContent input[type='url'], #funcContent [contenteditable='true']"
    )).filter((field) => !field.closest?.("[data-unipa-extension]"));
    entry.fields.forEach((saved, index) => {
      const field = (saved.key && document.getElementById(saved.key)) ||
        (saved.key && document.querySelector(`[name="${CSS.escape(saved.key)}"]`)) ||
        all[index];
      if (!field || field.disabled || field.readOnly || field.closest?.("[data-unipa-extension]")) return;
      if (field.matches?.("[contenteditable='true']")) field.innerText = saved.value || "";
      else field.value = saved.value || "";
      field.dispatchEvent(new Event("input", { bubbles: true }));
      field.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }

  function readStatusText() {
    return Array.from(document.querySelectorAll(".ui-messages-info, .ui-growl-item, #messageDialogArea, .ui-messages-error"))
      .map((node) => node.textContent || "").join(" ").trim();
  }

  function waitForSubmitResult(timeoutMs = 9000, baseline = readStatusText()) {
    return new Promise((resolve) => {
      const startedAt = Date.now();
      const timer = window.setInterval(() => {
        if (!started) {
          clearInterval(timer);
          resolve(false);
          return;
        }
        const text = readStatusText();
        if (text && text !== baseline) {
          if (/エラー|失敗|メンテナンス|停止中/.test(text)) {
            clearInterval(timer);
            resolve(false);
            return;
          }
          if (/保存|登録|完了|提出|受付/.test(text)) {
            clearInterval(timer);
            resolve(true);
            return;
          }
        }
        if (Date.now() - startedAt >= timeoutMs) {
          clearInterval(timer);
          resolve(false);
        }
      }, 300);
    });
  }

  async function checkRecovered() {
    if (namespace.utils?.isJstMaintenanceWindow?.()) return false;
    try {
      const response = await fetch(location.href, { method: "HEAD", credentials: "same-origin", cache: "no-store" });
      if (!response.ok) return false;
      const finalUrl = String(response.url || "").toLowerCase();
      if (/pky00101|pky50101|shibboleth|microsoftonline|\/login/.test(finalUrl)) return false;
      return true;
    } catch (_error) {
      return false;
    }
  }

  function confirmAutoSubmit(entry) {
    return new Promise((resolve) => {
      confirmResolver = resolve;
      if (document.getElementById("unipa-outage-confirm")) {
        resolve(false);
        return;
      }
      const overlay = document.createElement("div");
      overlay.id = "unipa-outage-confirm";
      overlay.dataset.unipaExtension = "true";
      overlay.setAttribute("role", "dialog");
      overlay.setAttribute("aria-modal", "true");
      overlay.className = "unipa-outage-overlay";
      const box = document.createElement("div");
      box.className = "unipa-outage-dialog";
      const title = document.createElement("p");
      title.className = "unipa-outage-dialog-title";
      title.textContent = "サービスが復旧しました";
      const body = document.createElement("p");
      body.className = "unipa-outage-dialog-body";
      body.textContent = `下書き「${entry.title || "無題"}」を自動提出しますか？`;
      const actions = document.createElement("div");
      actions.className = "unipa-outage-dialog-actions";
      const okButton = document.createElement("button");
      okButton.type = "button";
      okButton.className = "unipa-outage-button is-primary";
      okButton.textContent = "提出する";
      const cancelButton = document.createElement("button");
      cancelButton.type = "button";
      cancelButton.className = "unipa-outage-button";
      cancelButton.textContent = "あとで手動提出";
      const done = (value) => {
        if (confirmResolver === resolve) confirmResolver = null;
        overlay.remove();
        resolve(value);
      };
      okButton.addEventListener("click", () => done(true));
      cancelButton.addEventListener("click", () => done(false));
      actions.append(cancelButton, okButton);
      box.append(title, body, actions);
      overlay.append(box);
      document.body?.appendChild(overlay);
      okButton.focus();
    });
  }

  function clearStaleFailureFlagIfHealthy() {
    try {
      if (!sessionStorage.getItem("unipa.outage.failedAt")) return;
      if (namespace.utils?.isJstMaintenanceWindow?.()) return;
      if (document.getElementById("portalSupport") || document.getElementById("menuForm")) {
        sessionStorage.removeItem("unipa.outage.failedAt");
      }
    } catch (_error) {}
  }

  function isVisibleNode(node) {
    if (!node || node.nodeType !== 1) return false;
    if (namespace.utils?.isElementHidden ? namespace.utils.isElementHidden(node) : (
      node.hidden || node.getAttribute?.("aria-hidden") === "true" ||
      node.style?.display === "none" || node.style?.visibility === "hidden" ||
      node.classList?.contains?.("ui-hidden-container") || node.classList?.contains?.("ui-helper-hidden")
    )) return false;
    let isFixed = false;
    try {
      if (typeof getComputedStyle === "function") {
        const cs = getComputedStyle(node);
        if (cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0") return false;
        isFixed = cs.position === "fixed";
      }
    } catch (_error) {}
    return node.offsetParent !== null || isFixed;
  }

  async function flushQueue() {
    if (inFlight || !started) return;
    // 通常ログイン中のページで不要な HEAD リクエストを撃って JSF セッションを壊さない。
    // 停止中/直近提出失敗からの復旧確認が必要な場合、または対象ページに下書きキューがある場合のみ処理する。
    if (!isRestoreTargetPage()) return;
    const queue = await readQueue();
    if (queue === null) return;
    const pendingSubmitQueue = queue.filter((item) => item && item.kind !== MAINT_KIND);
    if (!pendingSubmitQueue.length) {
      hideBanner();
      return;
    }
    const entry = pendingSubmitQueue.find((item) => item.pageKey === pageKey());
    if (!entry) return;
    if (namespace.utils?.isJstMaintenanceWindow?.()) {
      showBanner(entry.autoSubmit);
      return;
    }
    if (entry.declined) return;
    if (!entry.autoSubmit) {
      namespace.utils.debugLog?.("outage", "ファイル提出ありのため手動提出を案内", { title: entry.title });
      return;
    }
    if (!findSubmitButton()) return;
    if (failureRecorded() && !await checkRecovered()) {
      showBanner(entry.autoSubmit);
      return;
    }
    inFlight = true;
    try {
      if (!entry.confirmed) {
        const accepted = await confirmAutoSubmit(entry);
        if (!started) return;
        if (!accepted) {
          entry.declined = true;
          const freshQueue = await readQueue();
          if (freshQueue === null) return;
          await writeQueue(freshQueue.map((item) => item.pageKey === entry.pageKey ? entry : item));
          showToast("手動で提出してください");
          return;
        }
        entry.confirmed = true;
        const freshQueue = await readQueue();
        if (freshQueue === null) return;
        await writeQueue(freshQueue.map((item) => item.pageKey === entry.pageKey ? entry : item));
      }
      const button = findSubmitButton();
      if (!button) return;
      restoreFields(entry);
      const baseline = readStatusText();
      button.click();
      let ok = await waitForSubmitResult(9000, baseline);
      if (!started) return;
      if (!ok) {
        const fallback = await namespace.utils.postPartialForm?.(button);
        namespace.utils.debugLog?.("outage", "予備経路", fallback);
        ok = fallback?.ok === true;
      }
      if (ok) {
        const doneTitle = normalizeItemTitle(entry.title);
        const freshQueue = await readQueue();
        if (freshQueue === null) return;
        await writeQueue(freshQueue.filter((item) => item.pageKey !== entry.pageKey &&
          !(item?.kind === MAINT_KIND && normalizeItemTitle(item.title) === doneTitle)));
        hideBanner();
        namespace.utils.debugLog?.("outage", "自動提出しました", { title: entry.title });
      } else {
        trackFailure();
      }
    } finally {
      inFlight = false;
    }
  }

  function installFailureHook() {
    if (failureHookInstalled) return;
    failureHookInstalled = true;
    document.addEventListener("click", (event) => {
      if (!started) return;
      const button = event.target?.closest?.("button, input[type='button'], input[type='submit']");
      if (!button || !isRestoreTargetPage()) return;
      const text = String(button.innerText || button.textContent || button.value || "").trim();
      if (!SUBMIT_LABELS.some((label) => text === label || text.startsWith(label))) return;
      // 押下後にエラー・メンテナンス画面へ遷移または可視のエラーメッセージが出た場合のみ停止記録する
      // (全ページに非表示常駐する .errMessageDlgAlt2 等の誤爆を防ぐため可視ノードのみ検査)
      trackTimeout(() => {
        const errAreaText = Array.from(document.querySelectorAll(
          ".ui-messages-error, .errMessage, .errMessageDlgAlt, .errMessageDlgAlt2, .warnMessageDlgAlt, .ui-message-error, #errArea"
        ))
          .filter(isVisibleNode)
          .map((node) => String(node.innerText || node.textContent || ""))
          .join(" ");
        const titleText = String(document.title || "");
        const hasOutageSignal = /メンテナンス|サービス停止|利用停止|利用時間外|システム停止|503/i.test(`${titleText} ${errAreaText}`);
        if (hasOutageSignal) {
          trackFailure();
          saveDraft().catch(() => {});
        }
      }, 4000);
    }, true);
  }

  function showToast(message) {
    let toast = document.getElementById("unipa-outage-draft-toast");
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "unipa-outage-draft-toast";
      toast.dataset.unipaExtension = "true";
      toast.setAttribute("role", "status");
      toast.style.display = "none";
      document.body?.appendChild(toast);
    }
    toast.textContent = message;
    toast.style.display = "block";
    window.setTimeout(() => { toast.style.display = "none"; }, 4000);
  }

  // 停止画面での起案パネル + 復旧後の自動復元 (B方式)。
  // サーバー通信不可のためキャッシュ一覧から件名を起こし、本文は件名IDで端末保存する。
  function hasNormalPortalOrCourseShell() {
    return Boolean(document.querySelector("#funcContent, .yobiContArea, .jugyoListArea, #menuForm, #portalSupport, #loginForm"));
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

  // 操作継続不能画面 (「この画面を閉じてください」系) に起案パネルを出す。
  // 既知の画面 (profile/assignment等) およびログアウト・タイムアウト・再ログイン画面では絶対に出さない。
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

  // 回答画面は一覧の .enqHeaderGrid を持たないため独自に判定する。
  // (detectPageType を変えると巡回・走査に波及するため、復元判定はここに閉じる)
  function isAnswerPage() {
    return Boolean(document.querySelector(".enqHeaderTitle"));
  }

  function isRestoreTargetPage() {
    if (isTargetPage()) return true;
    return isAnswerPage();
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

  // 設問単位の起案に対応するため、処理済み記録は draft.key 単位とする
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

  // 設問単位の起案。key = itemId または itemId#index。旧形式 (keyなし) は単一メモ扱い。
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

  // 実ページ側の件名特定。ID一致が最優先、なければ題名 (+科目) 照合に退化する。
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
    // 一覧題名に実施者名が付く場合等のずれを吸収する (短文の誤爆防止で8文字以上)
    if (wantTitle.length >= 8) {
      return drafts.find((draft) => {
        const has = normalizeItemTitle(draft.title);
        return has.length >= 8 && (has.includes(wantTitle) || wantTitle.includes(has));
      }) || null;
    }
    return null;
  }

  // 欄下の貼り付けボタン方式。空欄1つの場合の自動転記と併用する。
  function removePasteButtons(itemId) {
    document.querySelectorAll(`[data-unipa-paste="${CSS.escape(itemId)}"]`).forEach((node) => node.remove());
  }

  function showPasteConfirm(draft, field) {
    if (document.getElementById("unipa-outage-paste-confirm")) return;
    const overlay = document.createElement("div");
    overlay.id = "unipa-outage-paste-confirm";
    overlay.dataset.unipaExtension = "true";
    overlay.setAttribute("role", "dialog");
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
    okButton.addEventListener("click", () => {
      overlay.remove();
      if (!document.contains(field) || String(fieldValue(field) || "").trim()) {
        showToast("欄が使用中のため貼り付けませんでした");
        return;
      }
      fillField(field, draft.text || "");
      markRestored(draftMarkKey(draft));
      removePasteButtons(draft.itemId);
      namespace.utils.debugLog?.("outage", "起案を貼り付け", { title: draft.title });
      // 手動提出の成功を見届けて起案を破棄する (失敗・離脱時は残す)
      waitForSubmitResult(30000).then((ok) => {
        if (!ok) return;
        const doneTitle = normalizeItemTitle(draft.title);
        removeMaintenanceDrafts((entry) => normalizeItemTitle(entry.title) === doneTitle).catch(() => {});
      }).catch(() => {});
    });
    cancelButton.addEventListener("click", () => overlay.remove());
    actions.append(cancelButton, okButton);
    box.append(title, body, area, actions);
    overlay.append(box);
    document.body?.appendChild(overlay);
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
    if (!started || isMaintenancePage() || !isRestoreTargetPage()) return;
    if (attempt === 1 && exhaustedPageKeys.has(pageKey())) return;
    const queue = await readQueue();
    const drafts = readMaintenanceDrafts(queue);
    // 処理済み扱いでも欄に本文がなければ再試行する (再読み込みで消失した場合)
    drafts.filter((draft) => isMarkedRestored(draftMarkKey(draft))).forEach((draft) => {
      if (!textFieldValues().some((value) => value === String(draft.text || ""))) {
        unmarkRestored(draftMarkKey(draft));
        namespace.utils.debugLog?.("outage", "復元再試行", { title: draft.title });
      }
    });
    const pending = drafts.filter((draft) => !isMarkedRestored(draftMarkKey(draft)));
    namespace.utils.debugLog?.("outage", "復元待機", { attempt, master: config.outageAutoSubmitEnabled !== false, drafts: drafts.length, pending: pending.length });
    if (config.outageAutoSubmitEnabled === false || !pending.length) return;
    const identity = pageItemIdentity();
    namespace.utils.debugLog?.("outage", "復元照合", { attempt, identity, pending: pending.length });
    const draft = matchMaintenanceDraft(pending, identity);
    if (!draft) {
      // Ajax遅延描画に備えて最大3回再試行する
      if (attempt < 3) trackTimeout(() => tryRestoreMaintenanceDraft(attempt + 1).catch(() => {}), 5000);
      else {
        exhaustedPageKeys.add(pageKey());
        namespace.utils.debugLog?.("outage", "復元不一致", { identity });
      }
      return;
    }
    const itemDrafts = pending.filter((entry) => entry.itemId === draft.itemId);
    // 設問紐付けのある起案は対応欄へ直接転記する (設問と欄が1対1のため安全)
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
      showToast(`メンテナンス中の下書きを${exactFilled}件復元しました。内容を確認して提出してください。`);
      namespace.utils.debugLog?.("outage", "起案を設問へ復元", { title: draft.title, filled: exactFilled });
      // 手動提出の成功を見届けて起案を破棄する (失敗・離脱時は残す)
      waitForSubmitResult(30000).then((ok) => {
        if (!ok) return;
        const doneTitle = normalizeItemTitle(draft.title);
        removeMaintenanceDrafts((entry) => normalizeItemTitle(entry.title) === doneTitle).catch(() => {});
      }).catch(() => {});
      return;
    }
    // 紐付けなしの旧形式メモは従来の単一欄・ボタン方式で扱う
    const legacy = itemDrafts.find((entry) => !entry.fieldKey && !(entry.fieldIndex >= 0));
    if (!legacy) {
      namespace.utils.debugLog?.("outage", "復元なし（対応欄なしor記入済み）", { title: draft.title });
      return;
    }
    renderPasteButtons(legacy);
    namespace.utils.debugLog?.("outage", "貼り付けボタンを表示", { title: legacy.title });
    // 遅延描画の欄にも追従する (貼り付け済みなら何もしない)
    [5000, 10000].forEach((delay) => {
      trackTimeout(() => {
        if (!started || isMarkedRestored(draftMarkKey(legacy))) return;
        renderPasteButtons(legacy);
      }, delay);
    });
    const empties = emptyTextFields();
    if (empties.length === 1) {
      // 空欄が1つの場合のみ自動転記する。逐次描画で欄が増える場合があるため、
      // 4秒後に数が安定していることを確認する
      const first = empties[0];
      await sleep(4000);
      if (!started) return;
      const again = emptyTextFields();
      if (again.length !== 1 || again[0] !== first) {
        namespace.utils.debugLog?.("outage", "復元保留（欄が変動）", { title: legacy.title, count: again.length });
        return;
      }
      markRestored(draftMarkKey(legacy));
      fillField(first, legacy.text || "");
      removePasteButtons(legacy.itemId);
      showToast("メンテナンス中の下書きを復元しました。内容を確認して提出してください。");
      namespace.utils.debugLog?.("outage", "起案を復元", { title: legacy.title });
      // 手動提出の成功を見届けて起案を破棄する (失敗・離脱時は残す)
      waitForSubmitResult(30000).then((ok) => {
        if (!ok) return;
        const doneTitle = normalizeItemTitle(legacy.title);
        removeMaintenanceDrafts((entry) => normalizeItemTitle(entry.title) === doneTitle).catch(() => {});
      }).catch(() => {});
      return;
    }
    if (!empties.length) {
      namespace.utils.debugLog?.("outage", "復元なし（空欄ゼロ）", { title: legacy.title });
      return;
    }
  }

  async function renderMaintenancePanel() {
    const deadEnd = !isMaintenancePage() && isDeadEndErrorPage();
    // 停止中起案パネルはメンテ中/提出失敗時、操作無効画面(deadEnd)は通常時も復帰導線と起案を表示する
    if (!started || config.outageAutoSubmitEnabled === false ||
        (!deadEnd && !(namespace.utils?.isJstMaintenanceWindow?.() || failureRecorded()))) {
      document.getElementById(MAINT_PANEL_ID)?.remove();
      return;
    }
    if (!isMaintenancePage() && !deadEnd) {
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
      queue = await readQueue().catch(() => []);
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
      ? "この画面は操作できませんが、入力内容は端末に自動保存され、課題・回答画面を開くと自動復元します。"
      : "サービス停止中（503応答）は直接提出できないため、ここでの入力を端末へ自動保存し、再開・ログイン後の課題画面で自動復元／提出します。";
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
      // 設定変更を即時反映する (OFF時はパネルを撤去)
      renderMaintenancePanel().catch(() => {});
      return;
    }
    if (window.top !== window) return;
    started = true;
    clearStaleFailureFlagIfHealthy();
    installFailureHook();
    if (isMaintenancePage() || isDeadEndErrorPage()) renderMaintenancePanel().catch(() => {});
    else trackTimeout(() => tryRestoreMaintenanceDraft().catch(() => {}), 3000);
    draftTimer = window.setInterval(() => {
      if (isOutage()) saveDraft().catch(() => {});
      else hideBanner();
    }, DRAFT_INTERVAL_MS);
    pollTimer = window.setInterval(() => {
      if (isMaintenancePage() || isDeadEndErrorPage()) return;
      flushQueue().catch(() => {});
      tryRestoreMaintenanceDraft().catch(() => {});
    }, POLL_INTERVAL_MS);
  }

  function stop() {
    started = false;
    // 確認ダイアログのPromiseを解決しないと flushQueue の await が永久に詰まる
    if (confirmResolver) {
      const settle = confirmResolver;
      confirmResolver = null;
      settle(false);
    }
    clearInterval(draftTimer);
    clearInterval(pollTimer);
    draftTimer = null;
    pollTimer = null;
    pendingTimers.forEach((id) => clearTimeout(id));
    pendingTimers.clear();
    exhaustedPageKeys.clear();
    hideBanner();
    document.getElementById(MAINT_PANEL_ID)?.remove();
    document.getElementById("unipa-outage-confirm")?.remove();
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
      clearStaleFailureFlagIfHealthy,
      confirmAutoSubmit,
      readQueue,
      saveDraft
    }
  };
  globalThis.UnipaExt = namespace;
})();
