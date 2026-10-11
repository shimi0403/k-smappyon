(function () {
  "use strict";

  const namespace = globalThis.UnipaExt || {};
  const { messages, storageKeys } = namespace.constants;
  const SESSION_REQUEST_EVENT = "unipa-ui-helper:session-request";
  const SESSION_RESPONSE_EVENT = "unipa-ui-helper:session-response";
  const SESSION_REQUEST_ATTRIBUTE = "data-unipa-session-request";
  const SESSION_RESPONSE_ATTRIBUTE = "data-unipa-session-response";
  const ACTIVITY_GRACE_MS = 90 * 1000;
  const DUPLICATE_GUARD_MS = 60 * 1000;

  let listenersInstalled = false;
  let inFlight = false;
  let lastAttemptAt = 0;
  let lastActivityAt = Date.now();

  function currentRoute() {
    return namespace.pageContext?.detectPageType?.() || document.documentElement.dataset.unipaPage || "unknown";
  }

  function isLoginLike() {
    if (currentRoute() === "login") return true;
    const url = location.href.toLowerCase();
    return url.includes("/pk/pky501/") || url.includes("login") || Boolean(document.getElementById("loginForm") || document.querySelector("input[type='password']"));
  }

  function containsConflictError() {
    const text = String(document.body?.innerText || document.body?.textContent || "").replace(/[\s　]+/g, " ");
    return /別の画面で操作|他の画面で操作|別画面で操作/.test(text);
  }

  function hasVisibleDialog() {
    return Array.from(document.querySelectorAll(".ui-dialog, [role='dialog']")).some((dialog) => {
      const style = getComputedStyle(dialog);
      return !dialog.hidden && dialog.getAttribute("aria-hidden") !== "true" && style.display !== "none" && style.visibility !== "hidden";
    });
  }

  function isEditable(element) {
    return Boolean(element?.matches?.("textarea, input:not([type='hidden']):not([type='button']):not([type='submit']):not([type='reset']), [contenteditable='true'], .fr-element[contenteditable='true'], .CodeMirror"));
  }

  function hasUnsavedInput() {
    if (isEditable(document.activeElement)) return true;
    return Array.from(document.querySelectorAll("textarea, input[type='text'], input[type='search'], input[type='email'], input[type='number'], input[type='password']"))
      .some((field) => !field.disabled && String(field.value || "") !== String(field.defaultValue || "")) ||
      Array.from(document.querySelectorAll("input[type='file']")).some((field) => field.files?.length) ||
      Array.from(document.querySelectorAll("[contenteditable='true']")).some((field) => String(field.textContent || "").trim());
  }

  function installActivityTracking() {
    if (listenersInstalled) return;
    listenersInstalled = true;
    const mark = () => { lastActivityAt = Date.now(); };
    ["pointerdown", "keydown", "wheel", "touchstart", "focusin"].forEach((type) => window.addEventListener(type, mark, { capture: true, passive: type !== "keydown" }));
    ["input", "change"].forEach((type) => document.addEventListener(type, mark, true));
  }

  async function recordStatus(result) {
    const status = { ...result, checkedAt: new Date().toISOString() };
    await chrome.storage.local.set({ [storageKeys.keepaliveStatus]: status }).catch(() => null);
    return result;
  }

  function defer(detail, route) {
    return recordStatus({ ok: true, state: "待機", detail, route, method: "公式通知確認" });
  }

  function requestOfficialPoll() {
    const root = document.documentElement;
    if (!root) return Promise.resolve({ ok: false, state: "失敗", detail: "ページを確認できませんでした。" });
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
    return new Promise((resolve) => {
      let settled = false;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        document.removeEventListener(SESSION_RESPONSE_EVENT, onResponse);
        resolve(result);
      };
      const onResponse = () => {
        let response = null;
        try {
          response = JSON.parse(root.getAttribute(SESSION_RESPONSE_ATTRIBUTE) || "null");
        } catch (_error) {
          response = null;
        }
        if (response?.id === id) finish(response);
      };
      const timeout = setTimeout(() => finish({ ok: true, state: "待機", method: "公式通知確認", detail: "公式の通知確認処理から応答がないため通信しませんでした。" }), 2500);
      document.addEventListener(SESSION_RESPONSE_EVENT, onResponse);
      root.setAttribute(SESSION_REQUEST_ATTRIBUTE, JSON.stringify({ id, at: Date.now() }));
      document.dispatchEvent(new Event(SESSION_REQUEST_EVENT));
    });
  }

  async function ping({ force = false } = {}) {
    const route = currentRoute();
    if (isLoginLike()) {
      return recordStatus({ ok: false, state: "期限切れ", detail: "ログイン画面が表示されています。", route, method: "公式通知確認" });
    }
    if (!location.hostname.endsWith("kokugakuin.ac.jp")) {
      return { ok: false, state: "対象外", detail: "K-SMAPYⅡ以外のページです。", route, method: "公式通知確認" };
    }
    if (containsConflictError()) {
      return recordStatus({ ok: false, state: "競合停止", detail: "別画面操作エラーを検出したため、自動通信を停止しました。", route, method: "公式通知確認" });
    }
    if (namespace.utils.isJstMaintenanceWindow()) {
      return defer("定期メンテナンス時間帯(2:00〜5:00)のため延期しました。", route);
    }
    if (inFlight) return defer("通知確認処理を実行中です。", route);
    if (!force && lastAttemptAt && Date.now() - lastAttemptAt < DUPLICATE_GUARD_MS) return defer("直前に確認済みです。", route);
    if (hasVisibleDialog()) return defer("ダイアログを開いているため延期しました。", route);
    if (hasUnsavedInput()) return defer("入力中の内容を保護するため延期しました。", route);
    if (!force && Date.now() - lastActivityAt < ACTIVITY_GRACE_MS) return defer("操作中のため延期しました。", route);

    inFlight = true;
    lastAttemptAt = Date.now();
    try {
      const result = await requestOfficialPoll();
      return recordStatus({ ...result, route, method: result?.method || "公式通知確認" });
    } catch (error) {
      return recordStatus({ ok: false, state: "失敗", detail: error?.message || String(error), route, method: "公式通知確認" });
    } finally {
      inFlight = false;
    }
  }

  function start() {
    installActivityTracking();
  }

  function stop() {
    inFlight = false;
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== messages.keepalivePing) return false;
    ping().then(sendResponse);
    return true;
  });

  namespace.sessionKeeper = { start, stop };
  globalThis.UnipaExt = namespace;
})();
