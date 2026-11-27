(function () {
  "use strict";

  const namespace = globalThis.UnipaExt || {};
  const { messages } = namespace.constants;
  const SESSION_REQUEST_EVENT = "unipa-ui-helper:session-request";
  const SESSION_RESPONSE_EVENT = "unipa-ui-helper:session-response";
  const SESSION_REQUEST_ATTRIBUTE = "data-unipa-session-request";
  const SESSION_RESPONSE_ATTRIBUTE = "data-unipa-session-response";
  const ACTIVITY_GRACE_MS = 90 * 1000;
  const DUPLICATE_GUARD_MS = 60 * 1000;

  let listenersInstalled = false;
  let active = false;
  let inFlight = false;
  let lastAttemptAt = 0;
  let lastActivityAt = Date.now();
  const dirtyEditables = new WeakSet();
  const markActivity = (event) => {
    lastActivityAt = Date.now();
    if (event?.type === "input") {
      const target = event.target?.closest?.("[contenteditable='true']");
      if (target && !target.closest?.("[data-unipa-extension], #unipa-learning-dashboard")) {
        dirtyEditables.add(target);
      }
    }
  };

  function currentRoute() {
    return namespace.pageContext?.detectPageType?.() || document.documentElement.dataset.unipaPage || "unknown";
  }

  function isLoginLike() {
    if (currentRoute() === "login") return true;
    const url = location.href.toLowerCase();
    if (url.includes("/pk/pky501/") || url.includes("login") || Boolean(document.getElementById("loginForm") || document.querySelector("input[type='password']"))) {
      return true;
    }
    if (/error\s*page|エラーページ|システム停止中/i.test(document.title || "")) return true;
    if (namespace.loginSessionHelper?.detectSessionTimeoutErrorPage?.(document, location)) return true;
    return false;
  }

  function containsConflictError() {
    if (namespace.utils?.hasConflictErrorInDocument) return namespace.utils.hasConflictErrorInDocument(document);
    const errEl = document.getElementById("errForm");
    const hasNav = Boolean(document.getElementById("menuForm") || document.getElementById("mainMenu") || document.getElementById("portalSupport") || document.getElementById("funcContent"));
    const scopeText = errEl ? String(errEl.innerText || "") : (!hasNav ? String(document.body?.innerText || "") : "");
    return /別の画面で操作|他の画面で操作|別画面で操作/.test(scopeText);
  }

  function hasVisibleDialog() {
    return Array.from(document.querySelectorAll(".ui-dialog, [role='dialog'], .ui-blockui, .ui-widget-overlay")).some((dialog) => {
      if (namespace.utils?.isElementHidden) return !namespace.utils.isElementHidden(dialog);
      const style = getComputedStyle(dialog);
      return !dialog.hidden && dialog.getAttribute("aria-hidden") !== "true" && style.display !== "none" && style.visibility !== "hidden";
    });
  }

  function isExtensionField(element) {
    return Boolean(element?.closest?.("[data-unipa-extension], #unipa-learning-dashboard"));
  }

  function isEditable(element) {
    if (!element || isExtensionField(element)) return false;
    return Boolean(element?.matches?.("textarea, input:not([type='hidden']):not([type='button']):not([type='submit']):not([type='reset']), [contenteditable='true'], .fr-element[contenteditable='true'], .CodeMirror"));
  }

  function hasUnsavedInput() {
    if (isEditable(document.activeElement)) return true;
    return Array.from(document.querySelectorAll("textarea, input[type='text'], input[type='search'], input[type='email'], input[type='number'], input[type='password']"))
      .some((field) => !isExtensionField(field) && !field.disabled && String(field.value || "") !== String(field.defaultValue || "")) ||
      Array.from(document.querySelectorAll("input[type='file']")).some((field) => !isExtensionField(field) && field.files?.length) ||
      Array.from(document.querySelectorAll("[contenteditable='true']")).some((field) => !isExtensionField(field) && dirtyEditables.has(field) && Boolean(String(field.textContent || "").trim()));
  }

  const WINDOW_ACTIVITY_EVENTS = ["pointerdown", "keydown", "wheel", "touchstart", "focusin"];
  const DOC_ACTIVITY_EVENTS = ["input", "change"];

  function installActivityTracking() {
    if (listenersInstalled) return;
    listenersInstalled = true;
    WINDOW_ACTIVITY_EVENTS.forEach((type) => window.addEventListener(type, markActivity, { capture: true, passive: type !== "keydown" }));
    DOC_ACTIVITY_EVENTS.forEach((type) => document.addEventListener(type, markActivity, true));
  }

  function removeActivityTracking() {
    if (!listenersInstalled) return;
    listenersInstalled = false;
    WINDOW_ACTIVITY_EVENTS.forEach((type) => window.removeEventListener(type, markActivity, { capture: true }));
    DOC_ACTIVITY_EVENTS.forEach((type) => document.removeEventListener(type, markActivity, true));
  }

  function requestOfficialPoll() {
    const root = document.documentElement;
    if (!root) return Promise.resolve({ ok: false });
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
      const timeout = setTimeout(() => finish({ ok: false, reason: "timeout" }), 2500);
      document.addEventListener(SESSION_RESPONSE_EVENT, onResponse);
      root.setAttribute(SESSION_REQUEST_ATTRIBUTE, JSON.stringify({ id, at: Date.now() }));
      document.dispatchEvent(new Event(SESSION_REQUEST_EVENT));
    });
  }

  async function ping({ force = false } = {}) {
    if (isLoginLike() || !location.hostname.endsWith("kokugakuin.ac.jp") || containsConflictError()) {
      return { ok: false };
    }
    if (namespace.utils.isJstMaintenanceWindow()) return { ok: true };
    if (inFlight) return { ok: true };
    if (!force && lastAttemptAt && Date.now() - lastAttemptAt < DUPLICATE_GUARD_MS) return { ok: true };
    if (hasVisibleDialog() || hasUnsavedInput()) return { ok: true };
    if (!force && Date.now() - lastActivityAt < ACTIVITY_GRACE_MS) return { ok: true };

    inFlight = true;
    lastAttemptAt = Date.now();
    try {
      const result = await requestOfficialPoll();
      return { ok: Boolean(result?.ok) };
    } catch (_error) {
      return { ok: false };
    } finally {
      inFlight = false;
    }
  }

  function start() {
    active = true;
    installActivityTracking();
  }

  function stop() {
    active = false;
    removeActivityTracking();
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== messages.keepalivePing) return false;
    if (!active) {
      sendResponse?.({ ok: false });
      return false;
    }
    ping()
      .then(sendResponse)
      .catch(() => sendResponse?.({ ok: false }));
    return true;
  });

  namespace.sessionKeeper = { start, stop };
  globalThis.UnipaExt = namespace;
})();
