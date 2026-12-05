(function () {
  "use strict";

  const namespace = globalThis.UnipaExt || {};
  const { messages } = namespace.constants;
  const SESSION_REQUEST_EVENT = "unipa-ui-helper:session-request";
  const SESSION_RESPONSE_EVENT = "unipa-ui-helper:session-response";
  const SESSION_REQUEST_ATTRIBUTE = "data-unipa-session-request";
  const SESSION_RESPONSE_ATTRIBUTE = "data-unipa-session-response";
  const ACTIVITY_GRACE_MS = 3 * 1000;
  const DUPLICATE_GUARD_MS = 60 * 1000;
  const RETRY_DELAY_MS = 15 * 1000;
  const STALE_RESUME_MS = 4 * 60 * 1000;

  let listenersInstalled = false;
  let active = false;
  let inFlight = false;
  let lastAttemptAt = 0;
  let lastServerTouchAt = Date.now();
  let lastActivityAt = Date.now();
  let retryTimer = null;

  const markActivity = () => {
    lastActivityAt = Date.now();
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

  function isExtensionNode(node) {
    return Boolean(node?.closest?.("[data-unipa-extension], #unipa-learning-dashboard"));
  }

  function hasBlockingOfficialDialog() {
    return Array.from(document.querySelectorAll(".ui-blockui, .ui-confirm-dialog")).some((dialog) => {
      if (isExtensionNode(dialog)) return false;
      if (namespace.utils?.isElementHidden) return !namespace.utils.isElementHidden(dialog);
      const style = getComputedStyle(dialog);
      return !dialog.hidden
        && dialog.getAttribute("aria-hidden") !== "true"
        && !dialog.classList.contains("ui-helper-hidden")
        && style.display !== "none"
        && style.visibility !== "hidden";
    });
  }

  const WINDOW_ACTIVITY_EVENTS = ["pointerdown", "keydown", "wheel", "touchstart"];
  const DOC_ACTIVITY_EVENTS = ["input", "change"];

  function onVisibilityChange() {
    if (!active || document.visibilityState !== "visible") return;
    if (Date.now() - lastServerTouchAt >= STALE_RESUME_MS) {
      ping({ allowRetry: true }).catch(() => {});
    }
  }

  function installActivityTracking() {
    if (listenersInstalled) return;
    listenersInstalled = true;
    WINDOW_ACTIVITY_EVENTS.forEach((type) => window.addEventListener(type, markActivity, { capture: true, passive: true }));
    DOC_ACTIVITY_EVENTS.forEach((type) => document.addEventListener(type, markActivity, true));
    document.addEventListener("visibilitychange", onVisibilityChange);
  }

  function removeActivityTracking() {
    if (!listenersInstalled) return;
    listenersInstalled = false;
    WINDOW_ACTIVITY_EVENTS.forEach((type) => window.removeEventListener(type, markActivity, { capture: true }));
    DOC_ACTIVITY_EVENTS.forEach((type) => document.removeEventListener(type, markActivity, true));
    document.removeEventListener("visibilitychange", onVisibilityChange);
  }

  function clearRetryTimer() {
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  }

  function scheduleRetry() {
    if (!active || retryTimer) return;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (active) ping({ allowRetry: false }).catch(() => {});
    }, RETRY_DELAY_MS);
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

  async function ping({ force = false, allowRetry = true } = {}) {
    if (isLoginLike() || !location.hostname.endsWith("kokugakuin.ac.jp") || containsConflictError()) {
      return { ok: false };
    }
    if (namespace.utils.isJstMaintenanceWindow()) return { ok: true };
    if (inFlight) return { ok: true };
    if (!force && Date.now() - lastServerTouchAt < DUPLICATE_GUARD_MS) {
      return { ok: true, skipped: "fresh" };
    }
    if (hasBlockingOfficialDialog() || (!force && Date.now() - lastActivityAt < ACTIVITY_GRACE_MS)) {
      if (allowRetry) scheduleRetry();
      return { ok: true, deferred: true };
    }

    clearRetryTimer();
    inFlight = true;
    lastAttemptAt = Date.now();
    try {
      const result = await requestOfficialPoll();
      if (result?.state === "維持") {
        lastServerTouchAt = Date.now();
        return { ok: true, state: "維持" };
      }
      if (result?.state === "待機" && allowRetry) {
        scheduleRetry();
        return { ok: true, deferred: true, state: "待機" };
      }
      return { ok: Boolean(result?.ok), state: result?.state || "" };
    } catch (_error) {
      return { ok: false };
    } finally {
      inFlight = false;
    }
  }

  function start() {
    active = true;
    lastServerTouchAt = Date.now();
    installActivityTracking();
  }

  function stop() {
    active = false;
    clearRetryTimer();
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

  namespace.sessionKeeper = { start, stop, ping };
  globalThis.UnipaExt = namespace;
})();
