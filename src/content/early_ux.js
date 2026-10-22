(function () {
  "use strict";
  const namespace = globalThis.UnipaExt || {};

  /*
   * document_start で動く早期適用。
   * 目的: 公式ロゴ / 科目色 / 設定ボタンを「描画される前」に適用し、
   * ページ遷移や自動更新(AJAX部分更新) のたびに一瞬消える/後からappearするちらつきを無くす。
   *
   * 設定値は sessionStorage のスナップショット (main.js / idle適用が書く) から同期的に読む。
   * 新規タブではスナップショットが無いので、chrome.storage の実settingsも非同期で突き合わせ、
   * 拡張が無効なら即座に適用を取り下げる (stop)。
   */
  const SETTINGS_KEY = "unipa.early.settings";
  const LOCAL_KEY = "unipa.early.settings";
  const STYLE_ID = "unipa-early-logo-hide";
  const SNAPSHOT_KEYS = [
    "extensionEnabled",
    "modernUiEnabled",
    "themeMode",
    "replaceHeaderLogoEnabled",
    "showHeaderActionButtons",
    "courseColorCodingEnabled"
  ];

  let observer = null;
  let applyTimer = null;
  let currentSettings = {};
  let started = false;
  let stopped = false;
  let lastWritten = "";

  // スナップショットはサイト origin の localStorage に載るため、値の種類と範囲を必ず検証する
  // (サイト側のJSが書き換えても、 Extension の状態を壊せないようにする)
  function sanitizeSnapshot(raw) {
    const out = {};
    if (!raw || typeof raw !== "object") return out;
    ["extensionEnabled", "modernUiEnabled", "replaceHeaderLogoEnabled", "showHeaderActionButtons", "courseColorCodingEnabled"].forEach((key) => {
      if (typeof raw[key] === "boolean") out[key] = raw[key];
    });
    if (["light", "dark", "system"].includes(raw.themeMode)) out.themeMode = raw.themeMode;
    return out;
  }

  function pickSnapshot(settings) {
    const payload = {};
    SNAPSHOT_KEYS.forEach((key) => {
      if (settings && Object.prototype.hasOwnProperty.call(settings, key)) {
        payload[key] = settings[key];
      }
    });
    return sanitizeSnapshot(payload);
  }

  function writeSnapshot(settings) {
    const payload = pickSnapshot(settings);
    const serialized = JSON.stringify(payload);
    if (serialized !== lastWritten) {
      // localStorage: タブ跨ぎで同期的に読める (新規タブでも設定を即座に 知れる)
      try { localStorage.setItem(LOCAL_KEY, serialized); } catch (_error) {}
      // sessionStorage: 同一タブの navigated
      try { sessionStorage.setItem(SETTINGS_KEY, serialized); } catch (_error) {}
      lastWritten = serialized;
    }
    return payload;
  }

  function readSnapshot() {
    // localStorage (タブ跨ぎ・同期) を先に、sessionStorage を次に読む
    try {
      const raw = localStorage.getItem(LOCAL_KEY);
      if (raw) {
        const parsed = sanitizeSnapshot(JSON.parse(raw));
        if (Object.keys(parsed).length) return parsed;
      }
    } catch (_error) {}
    try {
      const raw = sessionStorage.getItem(SETTINGS_KEY);
      if (!raw) return {};
      return sanitizeSnapshot(JSON.parse(raw));
    } catch (_error) {
      return {};
    }
  }

  // idle の適用 (page_enhancer) が実settingsを確定したら早期側へ同期する。
  // これにより「設定をOFFにした直後」も早期適用が古い値で再差し替えしない。
  function updateSettings(settings) {
    currentSettings = writeSnapshot(settings);
    // 設定が確定したのでロゴ状態を反映 (無効なら元に戻し、隠しフラグも解除)
    namespace.headerLogo?.apply?.(currentSettings);
    namespace.headerLogo?.setHideFlag?.(currentSettings.replaceHeaderLogoEnabled !== false, "header");
    applyThemeEarly(currentSettings);
    if (currentSettings.extensionEnabled === false) {
      stop();
    }
    return currentSettings;
  }

  // 差し替え前の公式ロゴを隠す (data属性が划るまで不可視にする)。
  // 隠すかどうかは html[data-unipa-logo-hide-header|stop] で切り替える (設定OFF時は隠さない)。
  function injectHideStyle() {
    const groups = namespace.headerLogo?.HIDE_CSS_SELECTORS || {};
    if (!groups.header?.length || document.getElementById(STYLE_ID)) return;
    // 全セレクタに属性スコープを付ける (1つだけ付けると他は常時隠れる)
    const scoped = [
      ...groups.header.map((part) => `html[data-unipa-logo-hide-header="true"] ${part.trim()}`),
      ...groups.stop.map((part) => `html[data-unipa-logo-hide-stop="true"] ${part.trim()}`)
    ].join(", ");
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `${scoped} { visibility: hidden !important; }`;
    (document.head || document.documentElement)?.appendChild(style);
  }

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

  // 早期適用の取り下げ (拡張無効時 / 停止時)。
  function stop() {
    stopped = true;
    observer?.disconnect();
    observer = null;
    started = false;
    clearTimeout(applyTimer);
    applyTimer = null;
    // 拡張が無効なら自前UIの表示フラグも外す
    document.documentElement?.classList?.remove("unipa-ext-active");
    namespace.headerLogo?.setHideFlag?.(false, "header");
    namespace.headerLogo?.setHideFlag?.(false, "stop");
    namespace.headerLogo?.restoreAll?.();
    document.getElementById("unipa-ksmappyon-settings-button")?.remove();
    namespace.courseColoring?.clearForeignCourseColors?.();
  }

  // モダンUIのテーマ属性を document_start で先行付与する。
  // main.js (document_idle) まで待っていると、遷移直後に描画される
  // 自前UI (更新ウィザード等) が一度だけ legacy 見た目になる。
  // 配色 (light/dark) も同時に付け、dark シートを初回描画から効かせる。
  function applyThemeEarly(settings) {
    const html = document.documentElement;
    if (!html?.dataset) return;
    const modern = settings?.modernUiEnabled !== false;
    html.dataset.unipaTheme = modern ? "modern" : "legacy";
    if (!modern) {
      delete html.dataset.unipaThemeMode;
      return;
    }
    if (modern) html.classList.add("unipa-ext-active");
    const prefersDark = Boolean(window.matchMedia?.("(prefers-color-scheme: dark)")?.matches);
    const resolved = namespace.themeUtils?.resolveThemeMode
      ? namespace.themeUtils.resolveThemeMode(String(settings?.themeMode || "system"), prefersDark)
      : "light";
    html.dataset.unipaThemeMode = resolved;
  }

  function start() {
    if (started) return;
    currentSettings = readSnapshot();
    if (currentSettings.extensionEnabled === false) {
      stopped = true;
      return;
    }
    stopped = false;
    started = true;
    applyThemeEarly(currentSettings);
    injectHideStyle();
    // 差し替えが有効なら、描画前から公式ロゴを隠す (差し替え完了|data属性| で解除される)
    namespace.headerLogo?.setHideFlag?.(currentSettings.replaceHeaderLogoEnabled !== false, "header");
    // 停止画面の意匠画像は設定と独立で常に差し替えるので、その隠しも最初から掛ける
    namespace.headerLogo?.setHideFlag?.(true, "stop");

    observer = new MutationObserver((mutations) => {
      if (stopped) return;
      for (const mutation of mutations) {
        if (mutation.type === "attributes") {
          applyNode(mutation.target);
          continue;
        }
        // 追加されたノードだけを対象にする (描画前に同期適用 / 走らせすぎない)
        for (const node of mutation.addedNodes || []) {
          if (node.nodeType === 1) applyNode(node);
        }
        // ヘッダーが作り直された場合は親側を見て設定ボタンを戻す
        if (mutation.target?.nodeType === 1 && mutation.target.matches?.("nav, header, #headerForm")) {
          applyNode(mutation.target);
        }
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

    // 権威値 (実settings) を非同期で突き合わせ、拡張が無効なら取り下げる
    try {
      chrome.storage?.local?.get?.("unipa.settings", (bag) => {
        const settings = bag?.["unipa.settings"];
        if (!settings) return;
        updateSettings(settings);
      });
    } catch (_error) {
      /* storage不可 (テスト環境等) は無視 */
    }
  }

  namespace.earlyUx = { start, stop, writeSnapshot, readSnapshot, updateSettings, SETTINGS_KEY };
  globalThis.UnipaExt = namespace;

  // document_start で即座に開始する (DOMが無い環境では開始しない)
  if (typeof document !== "undefined") namespace.earlyUx.start();
})();
