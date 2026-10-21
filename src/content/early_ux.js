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

  // idle の適用 (page_enhancer) が実settingsを確定したら早期側へ同期する。
  // これにより「設定をOFFにした直後」も早期適用が古い値で再差し替えしない。
  function updateSettings(settings) {
    writeSnapshot(settings);
    currentSettings = readSnapshot();
    namespace.headerLogo?.setHideFlag?.(currentSettings.replaceHeaderLogoEnabled !== false);
    return currentSettings;
  }

  // 差し替え前の公式ロゴを隠す (data属性が划るまで不可視にする)。
  // 隠すかどうかは html[data-unipa-logo-hide] で切り替える (設定OFF時は隠さない)。
  function injectHideStyle() {
    const selector = namespace.headerLogo?.HIDE_CSS_SELECTOR;
    if (!selector || document.getElementById(STYLE_ID)) return;
    // 全セレクタに属性スコープを付ける (1つだけ付けると他は常時隠れる)
    const scoped = selector
      .split(",")
      .map((part) => `html[data-unipa-logo-hide="true"] ${part.trim()}`)
      .join(", ");
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `${scoped} { visibility: hidden !important; }`;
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
    // 差し替えが有効なら、描画前から公式ロゴを隠す (差し替え完了|data属性| で解除される)
    namespace.headerLogo?.setHideFlag?.(currentSettings.replaceHeaderLogoEnabled !== false);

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

  namespace.earlyUx = { start, writeSnapshot, readSnapshot, updateSettings, SETTINGS_KEY };
  globalThis.UnipaExt = namespace;

  // document_start で即座に開始する (DOMが無い環境では開始しない)
  if (typeof document !== "undefined") namespace.earlyUx.start();
})();
