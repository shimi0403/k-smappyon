(function () {
  "use strict";
  const namespace = globalThis.UnipaExt || {};

  /*
   * 回答時間制限タイマーの停止 (テスト回答ページ)。
   * 実際の停止処理は MAIN world (page_bridge.js) で行う。
   * ここでは設定の判定・要求の送信・停止中表示のみを担う。
   */
  const REQUEST_EVENT = "unipa-ui-helper:timer-request";
  const RESPONSE_EVENT = "unipa-ui-helper:timer-response";
  const REQUEST_ATTRIBUTE = "data-unipa-timer-request";
  const RESPONSE_ATTRIBUTE = "data-unipa-timer-response";
  const TIMER_BLOCKED_EVENT = "unipa-ui-helper:timer-blocked";
  const TIMER_DISPLAY_SELECTOR = namespace.selectors?.DOM?.timerDisplay || "[id$='dispTestTime']";

  let observer = null;
  let active = false;
  let requested = false;
  let retryTimer = null;
  let seenTimerNode = null;
  let lastRequestId = "";

  function timerDisplayNode() {
    return document.querySelector(TIMER_DISPLAY_SELECTOR);
  }

  function hasTimer() {
    return Boolean(timerDisplayNode());
  }

  function updateChipText(blocked = document.documentElement?.getAttribute("data-unipa-timer-blocked") === "true") {
    const chip = document.getElementById("unipa-questionnaire-timer-chip");
    if (!chip) return;
    chip.textContent = blocked
      ? "時間到達・自動提出を停止中（手動提出できます）"
      : "自動提出を停止中（カウントダウン継続）";
  }

  function showChip() {
    if (!document.getElementById("unipa-questionnaire-timer-chip")) {
      const chip = document.createElement("div");
      chip.id = "unipa-questionnaire-timer-chip";
      chip.className = "unipa-timer-chip";
      chip.dataset.unipaExtension = "true";
      document.body?.appendChild(chip);
    }
    updateChipText();
  }

  function handleBlocked() {
    showChip();
    updateChipText(true);
  }

  function requestStop(action = "stop") {
    const root = document.documentElement;
    if (!root) return;
    const id = `timer-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    lastRequestId = id;
    root.setAttribute(REQUEST_ATTRIBUTE, JSON.stringify({ id, action }));
    document.dispatchEvent(new Event(REQUEST_EVENT));
  }

  function handleResponse() {
    const root = document.documentElement;
    if (!root) return;
    let response = null;
    try {
      response = JSON.parse(root.getAttribute(RESPONSE_ATTRIBUTE) || "{}");
    } catch (_error) {
      return;
    }
    if (lastRequestId && response?.id && response.id !== lastRequestId) return;
    if (!response?.ok) {
      // 応答が無い/失敗したら再試行できるように戻す
      requested = false;
      return;
    }
    if (response.action === "resume") return;
    if (response.detected === false) {
      requested = false;
      return;
    }
    showChip();
  }

  function tryStop() {
    const node = timerDisplayNode();
    if (!node) return;
    if (seenTimerNode && seenTimerNode !== node) requested = false;
    if (requested) return;
    seenTimerNode = node;
    requested = true;
    requestStop("stop");
    // 応答が無い場合は一定時間後に再試行できるように戻す
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (active && requested && !document.getElementById("unipa-questionnaire-timer-chip")) {
        requested = false;
        tryStop();
      }
    }, 3000);
  }

  function start(settings) {
    if (settings?.stopQuestionnaireTimer !== true) {
      if (active) stop();
      return;
    }
    if (active) {
      tryStop();
      return;
    }
    active = true;
    document.addEventListener(RESPONSE_EVENT, handleResponse);
    document.addEventListener(TIMER_BLOCKED_EVENT, handleBlocked);
    // タイマー表示が現れた時点で停止を要求し、消えたらチップと監視を片付ける (AJAX描画対応)
    observer = new MutationObserver(() => {
      if (!active) return;
      if (hasTimer()) {
        tryStop();
      } else if (requested || document.getElementById("unipa-questionnaire-timer-chip")) {
        clearTimeout(retryTimer);
        retryTimer = null;
        requested = false;
        seenTimerNode = null;
        document.getElementById("unipa-questionnaire-timer-chip")?.remove();
        requestStop("resume");
      }
    });
    const attach = () => {
      if (!active || !document.documentElement) return false;
      observer?.observe(document.documentElement, { childList: true, subtree: true });
      return true;
    };
    if (!attach()) {
      document.addEventListener("DOMContentLoaded", () => {
        if (!active) return;
        attach();
        tryStop();
      }, { once: true });
    }
    tryStop();
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", () => { if (active) tryStop(); }, { once: true });
    }
  }

  function stop() {
    const wasActive = active;
    active = false;
    clearTimeout(retryTimer);
    retryTimer = null;
    observer?.disconnect();
    observer = null;
    requested = false;
    seenTimerNode = null;
    document.removeEventListener(RESPONSE_EVENT, handleResponse);
    document.removeEventListener(TIMER_BLOCKED_EVENT, handleBlocked);
    document.getElementById("unipa-questionnaire-timer-chip")?.remove();
    // 停止を取り消す (設定OFFにしたらタイマーを戻す)
    if (wasActive) requestStop("resume");
  }

  namespace.questionnaireTimer = { start, stop };
  globalThis.UnipaExt = namespace;
})();
