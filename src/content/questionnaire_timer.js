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
  const TIMER_DISPLAY_SELECTOR = "[id$='dispTestTime']";

  let observer = null;
  let requested = false;

  function hasTimer() {
    return Boolean(document.querySelector(TIMER_DISPLAY_SELECTOR));
  }

  function showChip() {
    if (document.getElementById("unipa-questionnaire-timer-chip")) return;
    const chip = document.createElement("div");
    chip.id = "unipa-questionnaire-timer-chip";
    chip.className = "unipa-timer-chip";
    chip.dataset.unipaExtension = "true";
    chip.textContent = "回答タイマーを停止中";
    document.body?.appendChild(chip);
  }

  function requestStop(action = "stop") {
    const root = document.documentElement;
    if (!root) return;
    const id = `timer-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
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
    if (requested) return;
    if (!hasTimer()) return;
    requested = true;
    requestStop("stop");
    // 応答が無い場合は一定時間後に再試行できるように戻す
    setTimeout(() => {
      if (requested) {
        requested = false;
        tryStop();
      }
    }, 3000);
  }

  function start(settings) {
    stop();
    if (settings?.stopQuestionnaireTimer !== true) return;
    document.addEventListener(RESPONSE_EVENT, handleResponse);
    // タイマー表示が現れた時点で停止を要求する (AJAX描画 대응)
    observer = new MutationObserver(() => {
      if (hasTimer()) tryStop();
    });
    const attach = () => {
      if (!document.documentElement) return false;
      observer.observe(document.documentElement, { childList: true, subtree: true });
      return true;
    };
    if (!attach()) {
      document.addEventListener("DOMContentLoaded", () => {
        attach();
        tryStop();
      }, { once: true });
    }
    if (document.readyState === "complete") tryStop();
    else document.addEventListener("DOMContentLoaded", () => tryStop(), { once: true });
  }

  function stop() {
    observer?.disconnect();
    observer = null;
    requested = false;
    document.removeEventListener(RESPONSE_EVENT, handleResponse);
    document.getElementById("unipa-questionnaire-timer-chip")?.remove();
    // 停止を取り消す (設定OFFにしたらタイマーを戻す)
    requestStop("resume");
  }

  namespace.questionnaireTimer = { start, stop, hasTimer };
  globalThis.UnipaExt = namespace;
})();
