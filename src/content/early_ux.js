(function () {
  "use strict";
  const namespace = globalThis.UnipaExt || {};

  /*
   * document_start で動く早期適用。
   * 目的: 公式ロゴ / 科目色 / 設定ボタンを「描画される前」に適用し、
   * ページ遷移や自動更新(AJAX部分更新) のたびに一瞬消える/後からappearするちらつきを無くす。
   *
   * 設定値は sessionStorage のスナップショット (main.js が書く) から同期的に読む。
   * スナップショットが無い初回アクセス時のみ既定値で先行適用し、idle の適用で取り直す。
   */
  const SETTINGS_KEY = "unipa.early.settings";
  const STYLE_ID = "unipa-early-logo-hide";
  const SNAPSHOT_KEYS = [
    "extensionEnabled",
    "replaceHeaderLogoEnabled",
    "showHeaderActionButtons",
    "courseColorCodingEnabled"
  ];

  function writeSnapshot(settings) {
    try {
      const payload = {};
      SNAPSHOT_KEYS.forEach((key) => {
        if (settings && Object.prototype.hasOwnProperty.call(settings, key)) {
          payload[key] = settings[key];
        }
      });
      sessionStorage.setItem(SETTINGS_KEY, JSON.stringify(payload));
    } catch (_error) {
      /* sessionStorage不可 (プライベートモード等) は無視 */
    }
  }

  function readSnapshot() {
    try {
      const raw = sessionStorage.getItem(SETTINGS_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (_error) {
      return {};
    }
  }

  // 差し替え前の公式ロゴを隠す (data属性が划るまで不可視にする)。
  function injectHideStyle() {
    const selector = namespace.headerLogo?.HIDE_CSS_SELECTOR;
    if (!selector || document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `${selector} { visibility: hidden !important; }`;
    (document.head || document.documentElement)?.appendChild(style);
  }

  let currentSettings = {};

  function applyNode(node) {
    if (!node || node.nodeType !== 1) return;
    namespace.headerLogo?.apply(currentSettings, { root: node });
    if (node.matches?.("nav, #headerForm, header") || node.querySelector?.("nav")) {
      namespace.headerButton?.apply(currentSettings);
    }
    namespace.courseColoring?.apply(currentSettings, { root: node, clear: false });
  }

  function applyAll() {
    namespace.headerLogo?.apply(currentSettings);
    namespace.headerButton?.apply(currentSettings);
    namespace.courseColoring?.apply(currentSettings, { clear: false });
  }

  function start() {
    currentSettings = readSnapshot();
    if (currentSettings.extensionEnabled === false) return;
    injectHideStyle();

    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.type === "attributes") {
          applyNode(mutation.target);
          continue;
        }
        for (const node of mutation.addedNodes || []) applyNode(node);
      }
    });

    const attach = () => {
      if (!document.documentElement) return false;
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["src"]
      });
      return true;
    };

    if (!attach()) {
      document.addEventListener("DOMContentLoaded", () => {
        attach();
        applyAll();
      }, { once: true });
    }
    document.addEventListener("DOMContentLoaded", applyAll, { once: true });
  }

  namespace.earlyUx = { start, writeSnapshot, readSnapshot, SETTINGS_KEY };
  globalThis.UnipaExt = namespace;

  // document_start で即座に開始する (DOMが無い環境では開始しない)
  if (typeof document !== "undefined") namespace.earlyUx.start();
})();
