(function () {
  "use strict";
  // 停止中 (2:00-5:00 定期メンテ等) のテキスト回答支援:
  // キャッシュ表示は既存機能のまま、入力内容を下書き保存し、復旧後に自動提出する。
  // ファイル添付のある課題は対象外。同一ページ継続が前提 (再読み込みでファイル選択は復元不可のため)。
  const namespace = globalThis.UnipaExt || {};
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
      if (field.disabled || field.readOnly) return;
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
      return [];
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
    banner.style.cssText = "position:sticky;top:0;z-index:1200;padding:8px 12px;text-align:center;font-size:12px;font-weight:700;background:var(--unipa-warning-soft, #fef6ec);border-bottom:2px solid var(--unipa-warning, #e17009);";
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
    ));
    entry.fields.forEach((saved, index) => {
      const field = (saved.key && document.getElementById(saved.key)) ||
        (saved.key && document.querySelector(`[name="${CSS.escape(saved.key)}"]`)) ||
        all[index];
      if (!field || field.disabled || field.readOnly) return;
      if (field.matches?.("[contenteditable='true']")) field.innerText = saved.value || "";
      else field.value = saved.value || "";
      field.dispatchEvent(new Event("input", { bubbles: true }));
      field.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }

  function waitForSubmitResult(timeoutMs = 9000) {
    return new Promise((resolve) => {
      const startedAt = Date.now();
      const timer = window.setInterval(() => {
        const text = Array.from(document.querySelectorAll(".ui-messages-info, .ui-growl-item, #messageDialogArea, .ui-messages-error"))
          .map((node) => node.textContent || "").join(" ");
        if (/保存|登録|完了|提出|受付/.test(text)) {
          clearInterval(timer);
          resolve(true);
          return;
        }
        if (/エラー|失敗|メンテナンス|停止中/.test(text)) {
          clearInterval(timer);
          resolve(false);
          return;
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
      return response.ok;
    } catch (_error) {
      return false;
    }
  }

  function confirmAutoSubmit(entry) {
    return new Promise((resolve) => {
      if (document.getElementById("unipa-outage-confirm")) {
        resolve(false);
        return;
      }
      const overlay = document.createElement("div");
      overlay.id = "unipa-outage-confirm";
      overlay.dataset.unipaExtension = "true";
      overlay.setAttribute("role", "dialog");
      overlay.setAttribute("aria-modal", "true");
      overlay.style.cssText = "position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.4);";
      const box = document.createElement("div");
      box.style.cssText = "max-width:min(440px,calc(100vw - 48px));padding:20px;border-radius:12px;background:var(--unipa-surface-raised, #fff);color:var(--unipa-text, #222);font-size:14px;line-height:1.6;";
      const title = document.createElement("p");
      title.style.cssText = "margin:0 0 8px;font-weight:800;";
      title.textContent = "サービスが復旧しました";
      const body = document.createElement("p");
      body.style.cssText = "margin:0 0 16px;";
      body.textContent = `下書き「${entry.title || "無題"}」を自動提出しますか？`;
      const actions = document.createElement("div");
      actions.style.cssText = "display:flex;gap:8px;justify-content:flex-end;";
      const okButton = document.createElement("button");
      okButton.type = "button";
      okButton.textContent = "提出する";
      okButton.style.cssText = "padding:8px 16px;border:0;border-radius:8px;background:var(--unipa-primary, #005882);color:var(--unipa-on-primary, #fff);font-weight:700;cursor:pointer;";
      const cancelButton = document.createElement("button");
      cancelButton.type = "button";
      cancelButton.textContent = "後で手動提出";
      cancelButton.style.cssText = "padding:8px 16px;border:1px solid var(--unipa-line-strong, #999);border-radius:8px;background:var(--unipa-surface-raised, #fff);color:var(--unipa-text, #222);cursor:pointer;";
      const done = (value) => {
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

  async function flushQueue() {
    if (inFlight || !started) return;
    const queue = await readQueue();
    if (!queue.length) {
      hideBanner();
      return;
    }
    if (!await checkRecovered()) {
      const current = queue.find((item) => item.pageKey === pageKey());
      if (current) showBanner(current.autoSubmit);
      return;
    }
    const entry = queue.find((item) => item.pageKey === pageKey());
    if (!entry) return;
    if (entry.declined) return;
    if (!entry.autoSubmit) {
      namespace.utils.debugLog?.("outage", "ファイル提出ありのため手動提出を案内", { title: entry.title });
      return;
    }
    if (!entry.confirmed) {
      const accepted = await confirmAutoSubmit(entry);
      if (!accepted) {
        entry.declined = true;
        await writeQueue((await readQueue()).map((item) => item.pageKey === entry.pageKey ? entry : item));
        showToast("手動で提出してください");
        return;
      }
      entry.confirmed = true;
      await writeQueue((await readQueue()).map((item) => item.pageKey === entry.pageKey ? entry : item));
    }
    const button = findSubmitButton();
    if (!button) return;
    inFlight = true;
    try {
      restoreFields(entry);
      button.click();
      let ok = await waitForSubmitResult();
      if (!ok) {
        const fallback = await namespace.utils.postPartialForm?.(button);
        namespace.utils.debugLog?.("outage", "予備経路", fallback);
        ok = fallback?.ok === true;
      }
      if (ok) {
        const doneTitle = normalizeItemTitle(entry.title);
        await writeQueue((await readQueue()).filter((item) => item.pageKey !== entry.pageKey &&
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
    document.addEventListener("click", (event) => {
      const button = event.target?.closest?.("button, input[type='button'], input[type='submit']");
      if (!button || !isRestoreTargetPage()) return;
      const text = String(button.innerText || button.textContent || button.value || "").trim();
      if (!SUBMIT_LABELS.some((label) => text === label || text.startsWith(label))) return;
      // 押下後に結果が出ない/失敗した場合は次回ポーリングで下書き扱いにする
      window.setTimeout(() => {
        const bodyText = String(document.body?.innerText || "");
        if (/メンテナンス|停止中|エラー|失敗/.test(bodyText)) {
          trackFailure();
          saveDraft().catch(() => {});
        }
      }, 4000);
    }, true);
  }

  function showToast(message) {    let toast = document.getElementById("unipa-outage-draft-toast");
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "unipa-outage-draft-toast";
      toast.dataset.unipaExtension = "true";
      toast.setAttribute("role", "status");
      toast.style.cssText = "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483647;max-width:min(520px,calc(100vw - 32px));padding:10px 16px;border-radius:999px;background:var(--unipa-primary, #005882);color:var(--unipa-on-primary, #fff);font-size:13px;";
      document.body?.appendChild(toast);
    }
    toast.textContent = message;
    toast.style.display = "block";
    window.setTimeout(() => { toast.style.display = "none"; }, 4000);
  }

  // 停止画面 (Jga00101) での起案パネル + 復旧後の自動復元 (B方式)。
  // サーバー通信不可のためキャッシュ一覧から件名を起こし、本文は件名IDで端末保存する。
  function isMaintenancePage() {
    if (/Jga00101\.xhtml/.test(location.pathname)) return true;
    if (/システム停止中/.test(document.title || "")) return true;
    const bodyText = String(document.body?.innerText || "");
    return /サービス停止中/.test(bodyText) && !document.querySelector("#funcContent");
  }

  const normalizeItemTitle = namespace.utils.normalizeKey;

  // 操作継続不能画面 (「この画面を閉じてください」系) にも起案パネルを出す。
  // 既知の画面 (profile/assignment等) では出さない。不明画面かつ入力欄なしに限定する。
  function isDeadEndErrorPage() {
    if (isMaintenancePage()) return false;
    try {
      if ((namespace.pageContext?.detectPageType?.() || "unknown") !== "unknown") return false;
    } catch (_error) {}
    const bodyText = String(document.body?.innerText || "");
    if (!/この画面を閉じて/.test(bodyText)) return false;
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
    const drafts = readMaintenanceDrafts(queue);
    if (!drafts.length) return;
    const next = queue.filter((entry) => entry?.kind !== MAINT_KIND || !predicate(entry));
    if (next.length !== queue.length) await writeQueue(next);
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
      items.push({
        itemId: entry.id,
        type: "課題",
        title: entry.title,
        lessonName: entry.lessonName || "",
        date: entry.date || "",
        requiresFile: details[entry.id]?.requiresFile === true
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

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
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
    overlay.style.cssText = "position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.4);";
    const box = document.createElement("div");
    box.style.cssText = "max-width:min(520px,calc(100vw - 48px));padding:20px;border-radius:12px;background:var(--unipa-surface-raised, #fff);color:var(--unipa-text, #222);font-size:14px;line-height:1.6;";
    const title = document.createElement("p");
    title.style.cssText = "margin:0 0 8px;font-weight:800;";
    title.textContent = "起案を貼り付けますか";
    const body = document.createElement("p");
    body.style.cssText = "margin:0 0 8px;";
    body.textContent = `「${draft.title || "無題"}」の内容は以下の通りです。`;
    const area = document.createElement("textarea");
    area.readOnly = true;
    area.value = draft.text || "";
    area.style.cssText = "width:100%;min-height:120px;box-sizing:border-box;padding:8px;border:1px solid var(--unipa-line-strong, #999);border-radius:8px;font-size:13px;";
    const actions = document.createElement("div");
    actions.style.cssText = "display:flex;gap:8px;justify-content:flex-end;margin-top:12px;";
    const okButton = document.createElement("button");
    okButton.type = "button";
    okButton.textContent = "貼り付ける";
    okButton.style.cssText = "padding:8px 16px;border:0;border-radius:8px;background:var(--unipa-primary, #005882);color:var(--unipa-on-primary, #fff);font-weight:700;cursor:pointer;";
    const cancelButton = document.createElement("button");
    cancelButton.type = "button";
    cancelButton.textContent = "やめる";
    cancelButton.style.cssText = "padding:8px 16px;border:1px solid var(--unipa-line-strong, #999);border-radius:8px;background:var(--unipa-surface-raised, #fff);color:var(--unipa-text, #222);cursor:pointer;";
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
      button.textContent = "起案を貼り付け";
      button.style.cssText = "margin-top:4px;padding:4px 12px;border:1px solid var(--unipa-primary, #005882);border-radius:8px;background:var(--unipa-primary-soft, #e8f4f8);color:var(--unipa-primary, #005882);font-size:12px;cursor:pointer;";
      button.addEventListener("click", () => {
        showPasteConfirm(draft, field);
      });
      field.after(button);
    });
  }

  async function tryRestoreMaintenanceDraft(attempt = 1) {
    if (!started || isMaintenancePage() || !isRestoreTargetPage()) return;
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
      if (attempt < 3) window.setTimeout(() => tryRestoreMaintenanceDraft(attempt + 1).catch(() => {}), 5000);
      else namespace.utils.debugLog?.("outage", "復元不一致", { identity });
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
      showToast(`停止中の起案を${exactFilled}件復元しました。確認して提出してください。`);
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
      window.setTimeout(() => {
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
      showToast("停止中の起案を復元しました。確認して提出してください。");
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
    // 起案パネルはサーバー停止中 (定期メンテ時間帯または直近の提出失敗) のみ表示する
    if (!started || config.outageAutoSubmitEnabled === false ||
        !(namespace.utils?.isJstMaintenanceWindow?.() || failureRecorded())) {
      document.getElementById(MAINT_PANEL_ID)?.remove();
      return;
    }
    const deadEnd = !isMaintenancePage() && isDeadEndErrorPage();
    if (!isMaintenancePage() && !deadEnd) {
      document.getElementById(MAINT_PANEL_ID)?.remove();
      return;
    }
    if (document.getElementById(MAINT_PANEL_ID)) return;
    let items = [];
    try {
      items = await readMaintenanceTargets();
    } catch (_error) {
      items = [];
    }
    const queue = await readQueue().catch(() => []);
    const drafts = readMaintenanceDrafts(queue);
    const draftByKey = new Map(drafts.map((draft) => [draft.key || draft.itemId, draft]));

    function memoArea(item, questionIndex, questionText, placeholder) {
      const key = draftKey(item.itemId, questionIndex);
      const area = document.createElement("textarea");
      area.dataset.draftKey = key;
      area.placeholder = placeholder || "ここに入力（端末に自動保存）";
      area.value = draftByKey.get(key)?.text || "";
      area.style.cssText = "width:100%;min-height:64px;box-sizing:border-box;padding:8px;border:1px solid var(--unipa-line-strong, #999);border-radius:8px;font-size:13px;";
      const status = document.createElement("p");
      status.style.cssText = "margin:4px 0 0;color:var(--unipa-success, #0a7);font-size:12px;";
      if (area.value) status.textContent = "保存済み";
      let timer = null;
      area.addEventListener("input", () => {
        status.textContent = "保存中…";
        clearTimeout(timer);
        timer = setTimeout(() => {
          saveMaintenanceDraft(item, questionIndex, area.value).then(() => {
            status.textContent = area.value.trim() ? "保存済み" : "";
          }).catch(() => { status.textContent = "保存失敗"; });
        }, 800);
      });
      const removeButton = document.createElement("button");
      removeButton.type = "button";
      removeButton.textContent = "起案を削除";
      removeButton.style.cssText = "margin-top:6px;padding:4px 12px;border:1px solid var(--unipa-line-strong, #999);border-radius:8px;background:var(--unipa-surface-raised, #fff);color:var(--unipa-text, #222);cursor:pointer;font-size:12px;";
      removeButton.addEventListener("click", () => {
        removeMaintenanceDrafts((draft) => (draft.key || draft.itemId) === key).then(() => {
          area.value = "";
          status.textContent = "";
        }).catch(() => null);
      });
      const wrap = document.createElement("div");
      wrap.style.cssText = "margin:0 0 8px;";
      if (questionText) {
        const question = document.createElement("p");
        question.style.cssText = "margin:0 0 4px;font-weight:700;font-size:12px;";
        question.textContent = questionText;
        wrap.append(question);
      }
      wrap.append(area, status, removeButton);
      return wrap;
    }

    const panel = document.createElement("section");
    panel.id = MAINT_PANEL_ID;
    panel.dataset.unipaExtension = "true";
    panel.style.cssText = "max-width:720px;margin:16px auto;padding:16px;border:2px solid var(--unipa-primary, #005882);border-radius:12px;background:var(--unipa-surface-raised, #fff);color:var(--unipa-text, #222);font-size:13px;line-height:1.6;";
    const heading = document.createElement("h2");
    heading.style.cssText = "margin:0 0 4px;font-size:15px;";
    heading.textContent = deadEnd ? "操作無効画面での起案メモ" : "停止中の起案メモ";
    const intro = document.createElement("p");
    intro.style.cssText = "margin:0 0 12px;color:var(--unipa-text-muted, #444);";
    intro.textContent = deadEnd
      ? "この画面は操作できませんが、ここでの入力は端末に保存され、課題・回答画面で自動復元します（テキストのみ）。"
      : "サーバー停止中のため送信できません。ここでの入力は端末に保存され、復旧後に課題・回答画面で自動復元します（テキストのみ）。";
    panel.append(heading, intro);
    if (!items.length) {
      const empty = document.createElement("p");
      empty.style.cssText = "margin:0;color:var(--unipa-text-muted, #444);";
      empty.textContent = "未提出・未回答のキャッシュがありません。事前に各画面を開いて一覧を読み込んでください。";
      panel.append(empty);
    }
    items.forEach((item) => {
      const block = document.createElement("div");
      block.style.cssText = "margin:0 0 12px;padding:10px;border:1px solid var(--unipa-line, #ccc);border-radius:8px;";
      const title = document.createElement("p");
      title.style.cssText = "margin:0 0 2px;font-weight:700;";
      title.textContent = `【${item.type}】${item.title}`;
      const meta = document.createElement("p");
      meta.style.cssText = "margin:0 0 6px;color:var(--unipa-text-muted, #555);font-size:12px;";
      meta.textContent = [item.lessonName, item.date, item.requiresFile ? "ファイル提出あり（自動提出対象外）" : "", item.basis ? `推定：${item.basis}` : ""].filter(Boolean).join(" / ");
      block.append(title, meta);
      const questions = item.type === "アンケート" && Array.isArray(item.questions) ? item.questions : [];
      if (questions.length) {
        const note = document.createElement("p");
        note.style.cssText = "margin:0 0 8px;color:var(--unipa-text-muted, #555);font-size:12px;";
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
    const anchor = document.querySelector("#unipa-maintenance-banner");
    if (anchor?.after) anchor.after(panel);
    else document.body?.append(panel);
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
    installFailureHook();
    if (isMaintenancePage() || isDeadEndErrorPage()) renderMaintenancePanel().catch(() => {});
    else window.setTimeout(() => tryRestoreMaintenanceDraft().catch(() => {}), 3000);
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
    clearInterval(draftTimer);
    clearInterval(pollTimer);
    draftTimer = null;
    pollTimer = null;
    hideBanner();
    document.getElementById(MAINT_PANEL_ID)?.remove();
    document.getElementById("unipa-outage-paste-confirm")?.remove();
    document.querySelectorAll("[data-unipa-paste]")?.forEach((node) => node.remove());
  }

  namespace.outageDrafts = { start, stop };
  globalThis.UnipaExt = namespace;
})();
