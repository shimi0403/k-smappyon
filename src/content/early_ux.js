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
  const CP_BADGE_CACHE_KEY = "unipa.cp.badge-cache";
  const BG_LAYER_ID = "unipa-custom-bg-layer";
  const BG_STORAGE_KEY = namespace.constants?.storageKeys?.customBgImage || "unipa.custom.bg-image";
  const LICENSE_STORAGE_KEY = namespace.constants?.storageKeys?.licenseState || "ksmappyon.license.state";
  const STYLE_ID = "unipa-early-logo-hide";
  const SNAPSHOT_KEYS = [
    "extensionEnabled",
    "allowTestCopyPasteEnabled",
    "monospaceFontEnabled",
    "themeMode",
    "customThemeEnabled",
    "customThemePreset",
    "customThemeBg",
    "customThemeSurface",
    "customThemeText",
    "customThemeAccent",
    "customBgEnabled",
    "customBgAutoThemeEnabled",
    "customBgOverlayOpacity",
    "customBgBlur",
    "customBgPanelOpacity",
    "customBgPositionX",
    "customBgPositionY",
    "showTopMenuContainer",
    "topMenuRefineEnabled",
    "replaceHeaderLogoEnabled",
    "showHeaderActionButtons",
    "courseColorCodingEnabled",
    "portalLessonBoxEnabled",
    "portalLessonColumns",
    "portalLessonButtonIconsEnabled",
    "profileCountBadgeEnabled",
    "classProfileRefineEnabled",
    "classProfileAutoExpandEnabled",
    "classProfileSidebarFontSize",
    "stopQuestionnaireTimer"
  ];

  let observer = null;
  let currentSettings = {};
  let cachedBgImageDataUrl = null;
  let lastAppliedBgImageDataUrl = "";
  let started = false;
  let stopped = false;
  let lastWritten = "";
  let visibilityRescueTimers = [];
  let visibilityRescueLoadHandler = null;
  const SKIP_MUTATION_TAGS = new Set(["HEAD", "META", "LINK", "STYLE", "SCRIPT", "TITLE", "OPTION", "BR", "HR"]);
  const LOGGED_IN_SHELL_SELECTOR = "#headerForm, #mainWrap, #portalSupport, #portalCont, #funcContent, #mainMenu";
  const OFFICIAL_FOUC_STYLE_RE = /^\*\{visibility:hidden;?\}$/i;

  // スナップショットはサイト origin の localStorage に載るため、値の種類と範囲を必ず検証する
  // (サイト側のJSが書き換えても、 Extension の状態を壊せないようにする)
  function sanitizeSnapshot(raw) {
    const out = {};
    if (!raw || typeof raw !== "object") return out;
    [
      "extensionEnabled", "allowTestCopyPasteEnabled", "monospaceFontEnabled", "stopQuestionnaireTimer", "customThemeEnabled", "customBgEnabled", "customBgAutoThemeEnabled",
      "showTopMenuContainer", "topMenuRefineEnabled",
      "replaceHeaderLogoEnabled", "showHeaderActionButtons", "courseColorCodingEnabled",
      "portalLessonBoxEnabled", "portalLessonButtonIconsEnabled", "profileCountBadgeEnabled",
      "classProfileRefineEnabled", "classProfileAutoExpandEnabled"
    ].forEach((key) => {
      if (typeof raw[key] === "boolean") out[key] = raw[key];
    });
    if (["light", "dark", "system"].includes(raw.themeMode)) out.themeMode = raw.themeMode;
    if (typeof raw.customThemePreset === "string" && /^[a-z0-9_-]{1,24}$/i.test(raw.customThemePreset)) {
      out.customThemePreset = raw.customThemePreset;
    }
    ["customThemeBg", "customThemeSurface", "customThemeText", "customThemeAccent"].forEach((key) => {
      if (typeof raw[key] === "string" && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(raw[key].trim())) {
        out[key] = raw[key].trim().toLowerCase();
      }
    });
    if (typeof raw.customBgOverlayOpacity === "number" && Number.isFinite(raw.customBgOverlayOpacity)) {
      out.customBgOverlayOpacity = Math.min(85, Math.max(0, Math.round(raw.customBgOverlayOpacity)));
    }
    if (typeof raw.customBgBlur === "number" && Number.isFinite(raw.customBgBlur)) {
      out.customBgBlur = Math.min(12, Math.max(0, Math.round(raw.customBgBlur)));
    }
    if (typeof raw.customBgPanelOpacity === "number" && Number.isFinite(raw.customBgPanelOpacity)) {
      out.customBgPanelOpacity = Math.min(100, Math.max(65, Math.round(raw.customBgPanelOpacity)));
    }
    if (typeof raw.customBgPositionX === "number" && Number.isFinite(raw.customBgPositionX)) {
      out.customBgPositionX = Math.min(100, Math.max(0, Math.round(raw.customBgPositionX)));
    }
    if (typeof raw.customBgPositionY === "number" && Number.isFinite(raw.customBgPositionY)) {
      out.customBgPositionY = Math.min(100, Math.max(0, Math.round(raw.customBgPositionY)));
    }
    if (typeof raw.portalLessonColumns === "number" && Number.isInteger(raw.portalLessonColumns) && raw.portalLessonColumns >= 1 && raw.portalLessonColumns <= 10) {
      out.portalLessonColumns = raw.portalLessonColumns;
    }
    if (typeof raw.classProfileSidebarFontSize === "number" && Number.isFinite(raw.classProfileSidebarFontSize)) {
      out.classProfileSidebarFontSize = Math.min(22, Math.max(12, Math.round(raw.classProfileSidebarFontSize)));
    }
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
      // localStorage: タブ跨ぎで同期的に読める (新規タブでも設定を即座に知れる)
      try { localStorage.setItem(SETTINGS_KEY, serialized); } catch (_error) {}
      // sessionStorage: 同一タブの navigated
      try { sessionStorage.setItem(SETTINGS_KEY, serialized); } catch (_error) {}
      lastWritten = serialized;
    }
    return payload;
  }

  function readSnapshot() {
    // localStorage (タブ跨ぎ・同期) を先に、sessionStorage を次に読む
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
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
  // プレビュー適用中は persistSnapshot: false で呼び出し、localStorage へ一時状態を永続化しない。
  function updateSettings(settings, options = {}) {
    currentSettings = options.persistSnapshot === false ? pickSnapshot(settings) : writeSnapshot(settings);
    if (currentSettings.extensionEnabled === false) {
      applyThemeEarly(currentSettings);
      stop();
      return currentSettings;
    }
    if (stopped) {
      stopped = false;
      started = true;
      if (!observer) observeMutations();
    }
    // 設定が確定したのでロゴ状態を反映 (無効なら元に戻し、隠しフラグも解除)
    namespace.headerLogo?.apply?.(currentSettings);
    namespace.headerLogo?.setHideFlag?.(currentSettings.replaceHeaderLogoEnabled === true, "header");
    applyThemeEarly(currentSettings);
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

  let cpBadgeCache = null;

  function normalizeCpCourseKey(value) {
    return String(value || "")
      .normalize("NFKC")
      .replace(/【[^】]*】/g, "")
      .replace(/[(（]\d{2,}[)）]/g, "")
      .replace(/ui-button/gi, "")
      .replace(/[（）()[\]［］「」『』]/g, "")
      .replace(/[\s　]+/g, "")
      .toLowerCase();
  }

  function readClassProfileBadgeCache() {
    if (cpBadgeCache !== null) return cpBadgeCache;
    try {
      const raw = sessionStorage.getItem(CP_BADGE_CACHE_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      cpBadgeCache = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch (_error) {
      cpBadgeCache = {};
    }
    return cpBadgeCache;
  }

  function writeClassProfileBadgeCache(entries) {
    const safe = {};
    if (entries && typeof entries === "object") {
      Object.entries(entries).forEach(([k, v]) => {
        if (!k || !v || typeof v !== "object") return;
        const flagClass = ["unipa-count-flag", "unipa-count-sub-flag", "unipa-clear-flag"].includes(v.flagClass) ? v.flagClass : "";
        const pending = ["assignment", "questionnaire", "clear"].includes(v.pending) ? v.pending : "";
        const text = String(v.text || "").slice(0, 12);
        if (flagClass && text) safe[k] = { flagClass, pending, text };
      });
    }
    cpBadgeCache = safe;
    try {
      sessionStorage.setItem(CP_BADGE_CACHE_KEY, JSON.stringify(safe));
    } catch (_error) {}
    return safe;
  }

  function extractCpWeekdayOrder(titleText, idx) {
    const days = ["月", "火", "水", "木", "金", "土", "日"];
    const text = String(titleText || "");
    const m = text.match(/([月火水木金土日])曜日?(?:オンデマンド[^】\]\)）]*)?[】\]\)）\s]*$/u)
      || text.match(/([月火水木金土日])曜日?/u);
    const dayIdx = m ? Math.max(0, days.indexOf(m[1])) : 7;
    return String(dayIdx * 1000 + 950 + idx + 1);
  }

  function compactCourseVodTextEarly(anchor) {
    if (!anchor) return;
    const isFlagNode = (node) => node?.nodeType === 1 && node.matches?.(".unipa-clear-flag, .unipa-count-flag, .unipa-count-sub-flag, .unipa-assignment-flag, .unipa-questionnaire-flag");
    let titleWrap = anchor.querySelector?.(":scope > .unipa-cp-title-text");
    if (!titleWrap) {
      const contentNodes = Array.from(anchor.childNodes || []).filter((node) => {
        if (isFlagNode(node)) return false;
        if (node.nodeType === 3 && !String(node.textContent || "").trim()) {
          return anchor.childNodes[0] && !isFlagNode(anchor.childNodes[0]);
        }
        return true;
      });
      if (!contentNodes.length) return;
      titleWrap = document.createElement("span");
      titleWrap.className = "unipa-cp-title-text";
      titleWrap.dataset.unipaCpPart = "1";
      contentNodes.forEach((node) => titleWrap.appendChild(node));
      anchor.appendChild(titleWrap);
    }
    if (titleWrap.dataset.unipaVodParsed === "1") return;
    titleWrap.dataset.unipaVodParsed = "1";
    const textNodes = Array.from(titleWrap.childNodes || []).filter((n) => n.nodeType === 3);
    textNodes.forEach((tn) => {
      const val = String(tn.textContent || "");
      const m = val.match(/(.*?)(【\s*([月火水木金土日])曜?日?\s*オンデマンド[^】]*】)(.*)/);
      if (!m) return;
      const frag = document.createDocumentFragment();
      if (m[1]) frag.appendChild(document.createTextNode(m[1]));
      const pill = document.createElement("span");
      pill.className = "unipa-cp-vod-pill";
      pill.dataset.unipaCpPart = "1";
      pill.dataset.unipaVodLabel = `${m[3]}VOD`;
      const sr = document.createElement("span");
      sr.className = "unipa-sr-only";
      sr.textContent = m[2];
      pill.appendChild(sr);
      frag.appendChild(pill);
      if (m[4]) frag.appendChild(document.createTextNode(m[4]));
      tn.replaceWith(frag);
    });
  }

  function applyCachedCpBadge(row, anchor, settings) {
    if (!row || !anchor || settings?.profileCountBadgeEnabled === false) return;
    if (anchor.querySelector?.(".unipa-clear-flag, .unipa-count-flag, .unipa-count-sub-flag")) return;
    const cache = readClassProfileBadgeCache();
    if (!cache || !Object.keys(cache).length) return;
    const key = normalizeCpCourseKey(anchor.textContent);
    const entry = key ? cache[key] : null;
    if (!entry) return;
    const flag = document.createElement("span");
    flag.className = entry.flagClass;
    flag.dataset.unipaExtension = "true";
    flag.textContent = entry.text;
    anchor.prepend(flag, document.createTextNode(" "));
    if (entry.flagClass === "unipa-clear-flag") anchor.dataset.unipaClearMark = "1";
    else anchor.dataset.unipaCountMark = "1";
    if (entry.pending) row.dataset.unipaCpPending = entry.pending;
  }

  function decorateClassProfileRows(root = document, settings = currentSettings) {
    if (stopped || settings?.extensionEnabled === false) return;
    const left = root?.id === "funcLeftContent"
      ? root
      : (root?.closest?.("#funcLeftContent") || (root?.querySelector?.("#funcLeftContent") || (root === document ? document.getElementById?.("funcLeftContent") : null)));
    if (!left) return;
    const panels = root?.classList?.contains?.("yobiContArea")
      ? [root]
      : (root?.closest?.(".yobiContArea") ? [root.closest(".yobiContArea")] : Array.from(left.querySelectorAll?.(".yobiContArea") || []));
    if (!panels.length) return;

    const refineOn = settings?.classProfileRefineEnabled !== false;
    const autoExpandOn = settings?.classProfileAutoExpandEnabled !== false;

    panels.forEach((panel) => {
      const content = panel.querySelector?.(":scope > .ui-panel-content");
      if (!content) return;
      if (autoExpandOn && panel.dataset?.unipaUserCollapsed !== "true" && (content.children?.length > 0 || String(content.textContent || "").trim().length > 0)) {
        if (content.style?.display === "none") {
          content.style.transition = "none";
          content.style.animation = "none";
          content.style.display = "block";
        }
        const collapsedInput = panel.querySelector?.("input[id$='_collapsed']");
        if (collapsedInput && collapsedInput.value !== "false") collapsedInput.value = "false";
        const icon = panel.querySelector?.(":scope > .ui-panel-titlebar .ui-panel-titlebar-icon .ui-icon");
        if (icon?.classList?.contains("ui-icon-plusthick")) {
          icon.classList.remove("ui-icon-plusthick");
          icon.classList.add("ui-icon-minusthick");
        }
      }
      if (!refineOn) return;

      const directPanels = Array.from(content.querySelectorAll?.(":scope > .ui-outputpanel, :scope > .classList > .ui-outputpanel") || []);
      const fallbackListItems = Array.from(content.querySelectorAll?.("li") || []).filter((li) => li.querySelector?.("a.ctrl-globalFixed, a.cpLink"));
      const fallbackItems = directPanels.length
        ? directPanels
        : (fallbackListItems.length
            ? fallbackListItems
            : Array.from(content.querySelectorAll?.(":scope > a.ctrl-globalFixed, :scope > a.cpLink") || []));
      const rows = fallbackItems.filter((row) => row.matches?.("a.ctrl-globalFixed, a.cpLink") || row.querySelector?.("a.ctrl-globalFixed, a.cpLink"));
      rows.forEach((row) => {
        if (!row.classList.contains("unipa-cp-course-row")) row.classList.add("unipa-cp-course-row");
        const anchor = row.matches?.("a.ctrl-globalFixed, a.cpLink") ? row : row.querySelector?.("a.ctrl-globalFixed, a.cpLink");
        compactCourseVodTextEarly(anchor);
        applyCachedCpBadge(row, anchor, settings);

        const existingWrap = row.querySelector?.(":scope > .unipa-cp-row-meta");
        const metaNodes = [];
        let seenAnchor = false;
        Array.from(row.childNodes || []).forEach((node) => {
          if (node === existingWrap) return;
          if (node === anchor || (node.contains && anchor && node.contains(anchor))) {
            seenAnchor = true;
            return;
          }
          if (!seenAnchor) return;
          if (node.nodeType === 3) {
            const codeMatch = String(node.textContent || "").trim();
            if (/^[（(]\s*\d{2,}\s*[)）]$/.test(codeMatch)) metaNodes.push({ kind: "code", node, text: codeMatch });
          } else if (node.nodeType === 1 && node.matches?.("button:not(.dispNone)")) {
            metaNodes.push({ kind: "btn", node });
          }
        });
        if (metaNodes.length) {
          let metaWrap = existingWrap;
          if (!metaWrap) {
            metaWrap = document.createElement("span");
            metaWrap.className = "unipa-cp-row-meta";
            metaWrap.dataset.unipaCpPart = "1";
            row.appendChild(metaWrap);
          }
          metaNodes.forEach((entry) => {
            if (entry.kind === "code") {
              const codeSpan = document.createElement("span");
              codeSpan.className = "unipa-cp-course-code";
              codeSpan.textContent = entry.text;
              entry.node.replaceWith(codeSpan);
              metaWrap.prepend(codeSpan);
            } else {
              metaWrap.appendChild(entry.node);
            }
          });
        }
      });

      const hasClassJigen = Boolean(content.querySelector?.(":scope > .classJigen"));
      const panelTitle = String(panel.querySelector?.(":scope > .ui-panel-titlebar")?.textContent || "").replace(/[\s\u3000]+/g, " ").trim();
      if (!hasClassJigen && rows.length > 1 && (/オンデマンド/.test(panelTitle) || content.querySelector?.(".unipa-cp-vod-pill"))) {
        rows.forEach((row, idx) => {
          const title = String(row.querySelector?.("a.ctrl-globalFixed, a.cpLink")?.textContent || "").replace(/[\s\u3000]+/g, " ").trim();
          const orderValue = extractCpWeekdayOrder(title, idx);
          if (row.style.order !== orderValue) row.style.order = orderValue;
          if (!row.dataset.unipaCpOrdered) row.dataset.unipaCpOrdered = "1";
        });
      }
    });
  }

  function applyNode(node) {
    if (stopped || !node || node.nodeType !== 1 || SKIP_MUTATION_TAGS.has(node.tagName)) return;
    if (node.dataset?.unipaCpPart === "1" || node.dataset?.unipaExtension) return;
    namespace.headerLogo?.apply(currentSettings, { root: node });
    if (node.matches?.("nav, #headerForm, header") || node.querySelector?.("nav")) {
      namespace.headerButton?.apply(currentSettings);
    }
    namespace.courseColoring?.apply(currentSettings, { root: node, clear: false });
    if (node.id === "funcLeftContent" || node.closest?.("#funcLeftContent") || node.querySelector?.("#funcLeftContent, .yobiContArea")) {
      decorateClassProfileRows(node, currentSettings);
    }
  }

  function clearVisibilityRescueTimers() {
    visibilityRescueTimers.forEach((id) => clearTimeout(id));
    visibilityRescueTimers = [];
    if (visibilityRescueLoadHandler && typeof window !== "undefined") {
      window.removeEventListener?.("load", visibilityRescueLoadHandler);
      visibilityRescueLoadHandler = null;
    }
  }

  // K-SMAPY の frameComponent.js は $(function(){ $(window).on('load', ...) }) で visible.css を追加するため、
  // キャッシュ高速読込等で window.load が先行すると公式の <style>*{visibility:hidden;}</style> が解除されず
  // 画面全体が真っ白で固まる。load 完了後もログイン済み本文DOMがあるのに body が hidden のままなら安全に解除する。
  function rescueStuckVisibility() {
    if (stopped || currentSettings?.extensionEnabled === false) return false;
    const body = document?.body;
    if (!body || typeof getComputedStyle !== "function") return false;
    if (getComputedStyle(body).visibility !== "hidden") return false;
    if (document.getElementById?.("loginForm")) return false;
    if (!document.querySelector?.(LOGGED_IN_SHELL_SELECTOR)) return false;

    const foucStyles = Array.from(document.querySelectorAll?.("style") || []).filter((styleEl) => {
      if (styleEl.id === STYLE_ID) return false;
      const compact = String(styleEl.textContent || "").replace(/\s+/g, "");
      return OFFICIAL_FOUC_STYLE_RE.test(compact);
    });
    if (!foucStyles.length) return false;

    foucStyles.forEach((styleEl) => {
      try {
        if (styleEl.sheet) styleEl.sheet.disabled = true;
      } catch (_error) {}
      styleEl.media = "not all";
    });

    if (typeof location !== "undefined" && /^\/uprx\//i.test(location.pathname || "")) {
      const hasVisibleLink = Array.from(document.querySelectorAll?.("link[rel='stylesheet']") || [])
        .some((link) => /\/css\/visible\.css/i.test(link.getAttribute?.("href") || link.href || ""));
      if (!hasVisibleLink && document.head) {
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.type = "text/css";
        link.href = "/uprx/css/visible.css";
        document.head.appendChild(link);
      }
    }
    if (document.documentElement?.dataset) {
      document.documentElement.dataset.unipaFoucRescued = "true";
    }
    return true;
  }

  function scheduleVisibilityRescue() {
    clearVisibilityRescueTimers();
    if (typeof window === "undefined" || typeof setTimeout !== "function") return;
    const queueCheck = (delay, requireReadyOrCookie = false) => {
      const id = setTimeout(() => {
        visibilityRescueTimers = visibilityRescueTimers.filter((entry) => entry !== id);
        if (requireReadyOrCookie && document.readyState !== "complete" && !/(?:^|;\s*)ViaServlet=/i.test(String(document.cookie || ""))) {
          return;
        }
        rescueStuckVisibility();
      }, delay);
      visibilityRescueTimers.push(id);
    };
    const armChecks = () => {
      if (stopped) return;
      queueCheck(400);
      queueCheck(1200);
    };
    if (document.readyState === "complete") {
      armChecks();
    } else {
      visibilityRescueLoadHandler = () => {
        visibilityRescueLoadHandler = null;
        armChecks();
      };
      window.addEventListener?.("load", visibilityRescueLoadHandler, { once: true });
      // 画像等の遅延で load が詰まった場合も ViaServlet 保有中なら 2.5 秒で白画面から救済する
      queueCheck(2500, true);
    }
  }

  function renderCustomBackground(settings = currentSettings, imageDataUrl = cachedBgImageDataUrl) {
    const html = document.documentElement;
    if (!html) return false;
    const enabled = !stopped && settings?.extensionEnabled !== false && settings?.customBgEnabled === true;
    const isValid = enabled && Boolean(namespace.themeUtils?.isValidBackgroundImageDataUrl?.(imageDataUrl));
    namespace.themeUtils?.applyCustomBackgroundAttributes?.(html, settings, { hasImage: isValid });

    const existing = document.getElementById(BG_LAYER_ID);
    if (!isValid) {
      existing?.remove();
      lastAppliedBgImageDataUrl = "";
      return false;
    }

    let layer = existing;
    let imgEl = layer?.querySelector?.(".unipa-custom-bg-image") || null;
    if (!layer || !imgEl) {
      existing?.remove();
      layer = document.createElement("div");
      layer.id = BG_LAYER_ID;
      layer.dataset.unipaExtension = "custom-bg";
      layer.setAttribute("aria-hidden", "true");
      imgEl = document.createElement("div");
      imgEl.className = "unipa-custom-bg-image";
      const overlayEl = document.createElement("div");
      overlayEl.className = "unipa-custom-bg-overlay";
      layer.append(imgEl, overlayEl);
      lastAppliedBgImageDataUrl = "";
    }
    if (lastAppliedBgImageDataUrl !== imageDataUrl || !imgEl.style.backgroundImage) {
      imgEl.style.backgroundImage = `url("${imageDataUrl}")`;
      lastAppliedBgImageDataUrl = imageDataUrl;
    }
    const host = document.body || document.documentElement;
    if (host && layer.parentNode !== host) {
      host.prepend(layer);
    }
    return true;
  }

  function refreshCustomBackground(settings, explicitImageDataUrl) {
    if (settings && typeof settings === "object") {
      currentSettings = { ...currentSettings, ...pickSnapshot(settings) };
    }
    if (explicitImageDataUrl !== undefined) {
      cachedBgImageDataUrl = typeof explicitImageDataUrl === "string" ? explicitImageDataUrl : "";
      renderCustomBackground(currentSettings, cachedBgImageDataUrl);
      return;
    }
    try {
      chrome.storage?.local?.get?.(BG_STORAGE_KEY, (bag) => {
        cachedBgImageDataUrl = typeof bag?.[BG_STORAGE_KEY] === "string" ? bag[BG_STORAGE_KEY] : "";
        renderCustomBackground(currentSettings, cachedBgImageDataUrl);
      });
    } catch (_error) {
      renderCustomBackground(currentSettings, cachedBgImageDataUrl || "");
    }
  }

  function syncCustomBackground(settings = currentSettings) {
    if (settings && typeof settings === "object") {
      currentSettings = { ...currentSettings, ...pickSnapshot(settings) };
    }
    if (stopped || currentSettings?.extensionEnabled === false || currentSettings?.customBgEnabled !== true) {
      renderCustomBackground(currentSettings, "");
      return;
    }
    if (cachedBgImageDataUrl === null) {
      refreshCustomBackground(currentSettings);
      return;
    }
    renderCustomBackground(currentSettings, cachedBgImageDataUrl);
  }

  function applyAll() {
    if (stopped) return;
    namespace.headerLogo?.apply(currentSettings);
    namespace.headerButton?.apply(currentSettings);
    namespace.courseColoring?.apply(currentSettings, { clear: false });
    decorateClassProfileRows(document, currentSettings);
    syncCustomBackground(currentSettings);
  }

  // 早期適用の取り下げ (拡張無効時 / 停止時)。
  function stop() {
    stopped = true;
    stopEarlyTimerStopRetry();
    clearVisibilityRescueTimers();
    observer?.disconnect();
    observer = null;
    started = false;
    // 拡張が無効なら自前UIの表示フラグも外す
    document.documentElement?.classList?.remove("unipa-ext-active");
    document.documentElement?.style?.removeProperty?.("--unipa-cp-sidebar-font-size");
    delete document.documentElement?.dataset?.unipaCpSidebarFontSize;
    delete document.documentElement?.dataset?.unipaCpAutoExpand;
    delete document.documentElement?.dataset?.unipaCpRefine;
    delete document.documentElement?.dataset?.unipaTopMenuRefine;
    delete document.documentElement?.dataset?.unipaMonospace;
    delete document.documentElement?.dataset?.unipaAllowTestCopy;
    document.getElementById(BG_LAYER_ID)?.remove();
    document.getElementById(STYLE_ID)?.remove();
    namespace.themeUtils?.applyCustomBackgroundAttributes?.(document.documentElement, null, { hasImage: false });
    namespace.themeUtils?.applyThemeAttributes?.(document.documentElement, { extensionEnabled: false }, false);
    namespace.themeUtils?.applyLessonBoxAttributes?.(document.documentElement, null, { active: false });
    namespace.headerLogo?.setHideFlag?.(false, "header");
    namespace.headerLogo?.setHideFlag?.(false, "stop");
    namespace.headerLogo?.restoreAll?.();
    const settingsBtn = document.getElementById("unipa-ksmappyon-settings-button");
    (settingsBtn?.closest("li") || settingsBtn)?.remove();
    namespace.headerButton?.removeInstallSpotlight?.();
    namespace.headerButton?.closeOverlay?.();
    namespace.courseColoring?.clearForeignCourseColors?.();
  }

  // 配色・等幅フォント等のテーマ属性を document_start で先行付与する。
  function applyThemeEarly(settings) {
    const html = document.documentElement;
    if (!html?.dataset) return;
    const enabled = settings?.extensionEnabled !== false;
    const prefersDark = Boolean(window.matchMedia?.("(prefers-color-scheme: dark)")?.matches);
    if (enabled) html.classList.add("unipa-ext-active");
    if (enabled && settings?.classProfileAutoExpandEnabled !== false) html.dataset.unipaCpAutoExpand = "true";
    else delete html.dataset.unipaCpAutoExpand;
    if (enabled && settings?.classProfileRefineEnabled !== false) html.dataset.unipaCpRefine = "true";
    else delete html.dataset.unipaCpRefine;
    if (enabled && settings?.allowTestCopyPasteEnabled !== false) html.dataset.unipaAllowTestCopy = "true";
    else delete html.dataset.unipaAllowTestCopy;
    if (enabled && settings?.showTopMenuContainer !== false && settings?.topMenuRefineEnabled !== false) {
      html.dataset.unipaTopMenuRefine = "true";
    } else {
      delete html.dataset.unipaTopMenuRefine;
    }
    if (enabled) {
      const rawSize = Math.round(Number(settings?.classProfileSidebarFontSize));
      const cpFontSize = Number.isFinite(rawSize) && rawSize > 0 ? Math.min(22, Math.max(12, rawSize)) : 14;
      html.style?.setProperty?.("--unipa-cp-sidebar-font-size", `${cpFontSize}px`);
      html.dataset.unipaCpSidebarFontSize = String(cpFontSize);
    } else {
      html.style?.removeProperty?.("--unipa-cp-sidebar-font-size");
      delete html.dataset.unipaCpSidebarFontSize;
    }
    const route = html.dataset.unipaPage || "";
    const lessonBoxActive = enabled && (!route || route === "portal");
    namespace.themeUtils?.applyLessonBoxAttributes?.(html, settings, { active: lessonBoxActive });
    if (namespace.themeUtils?.applyThemeAttributes) {
      namespace.themeUtils.applyThemeAttributes(html, settings, prefersDark);
    } else {
      delete html.dataset.unipaTheme;
      html.dataset.unipaThemeMode = enabled ? (settings?.themeMode === "dark" ? "dark" : settings?.themeMode === "light" ? "light" : prefersDark ? "dark" : "light") : "light";
      if (enabled && settings?.monospaceFontEnabled === true) html.dataset.unipaMonospace = "true";
      else delete html.dataset.unipaMonospace;
    }
    syncCustomBackground(settings);
  }

  function observeMutations() {
    observer?.disconnect?.();
    observer = new MutationObserver((mutations) => {
      if (stopped) return;
      if (currentSettings?.customBgEnabled === true && cachedBgImageDataUrl && !document.getElementById(BG_LAYER_ID)) {
        renderCustomBackground(currentSettings, cachedBgImageDataUrl);
      }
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
      if (stopped || !document.documentElement) return false;
      observer?.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["src"]
      });
      return true;
    };
    if (!attach()) {
      document.addEventListener("DOMContentLoaded", () => {
        if (stopped) return;
        attach();
        applyAll();
      }, { once: true });
    }
  }

  // 回答タイマー停止の早期要求 (document_start)。
  // idle側の questionnaireTimer 起動 (chrome.storage 非同期読取後) より前に
  // MAINへ停止を伝え、ページ側タイマーが0秒へ達する前に中和を開始する。
  const TIMER_REQUEST_EVENT = "unipa-ui-helper:timer-request";
  const TIMER_RESPONSE_EVENT = "unipa-ui-helper:timer-response";
  const TIMER_REQUEST_ATTRIBUTE = "data-unipa-timer-request";
  const TIMER_RESPONSE_ATTRIBUTE = "data-unipa-timer-response";
  let earlyTimerStopInterval = null;
  let earlyTimerStopAttempts = 0;
  let earlyTimerStopId = "";
  let earlyTimerStopListener = null;

  function stopEarlyTimerStopRetry() {
    if (earlyTimerStopInterval) {
      clearInterval(earlyTimerStopInterval);
      earlyTimerStopInterval = null;
    }
    if (earlyTimerStopListener) {
      document.removeEventListener?.(TIMER_RESPONSE_EVENT, earlyTimerStopListener);
      earlyTimerStopListener = null;
    }
  }

  function requestEarlyTimerStop() {
    const root = document.documentElement;
    if (!root) return;
    earlyTimerStopId = `early-timer-${Date.now()}`;
    try {
      root.setAttribute(TIMER_REQUEST_ATTRIBUTE, JSON.stringify({ id: earlyTimerStopId, action: "stop" }));
    } catch (_error) {}
    document.dispatchEvent(new Event(TIMER_REQUEST_EVENT));
  }

  function startEarlyTimerStop() {
    if (earlyTimerStopInterval) return;
    earlyTimerStopAttempts = 0;
    earlyTimerStopListener = () => {
      try {
        const response = JSON.parse(document.documentElement?.getAttribute(TIMER_RESPONSE_ATTRIBUTE) || "null");
        if (response?.id === earlyTimerStopId) stopEarlyTimerStopRetry();
      } catch (_error) {}
    };
    document.addEventListener(TIMER_RESPONSE_EVENT, earlyTimerStopListener);
    requestEarlyTimerStop();
    earlyTimerStopInterval = setInterval(() => {
      earlyTimerStopAttempts += 1;
      if (earlyTimerStopAttempts > 50) {
        stopEarlyTimerStopRetry();
        return;
      }
      requestEarlyTimerStop();
    }, 200);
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
    if (currentSettings.stopQuestionnaireTimer === true) startEarlyTimerStop();
    applyThemeEarly(currentSettings);
    injectHideStyle();
    // 差し替えが有効なら、描画前から公式ロゴを隠す (差し替え完了|data属性| で解除される)
    namespace.headerLogo?.setHideFlag?.(currentSettings.replaceHeaderLogoEnabled === true, "header");
    // 停止画面の意匠画像は設定と独立で常に差し替えるので、その隠しも最初から掛ける
    namespace.headerLogo?.setHideFlag?.(true, "stop");
    observeMutations();
    scheduleVisibilityRescue();
    document.addEventListener("DOMContentLoaded", applyAll, { once: true });

    // 権威値 (実settings)・ライセンス・背景画像を非同期で突き合わせ、拡張無効や未認証Pro設定を取り下げる
    try {
      chrome.storage?.local?.get?.(["unipa.settings", BG_STORAGE_KEY, LICENSE_STORAGE_KEY], (bag) => {
        cachedBgImageDataUrl = typeof bag?.[BG_STORAGE_KEY] === "string" ? bag[BG_STORAGE_KEY] : "";
        if (namespace.proPreview?.isActive?.()) return;
        const settings = bag?.["unipa.settings"];
        const licenseRecord = bag?.[LICENSE_STORAGE_KEY] || null;
        if (settings) {
          const gated = namespace.license?.applyFeatureGate
            ? namespace.license.applyFeatureGate(settings, licenseRecord, {}).settings
            : settings;
          updateSettings(gated);
        } else {
          renderCustomBackground(currentSettings, cachedBgImageDataUrl);
        }
      });
    } catch (_error) {
      /* storage不可 (テスト環境等) は無視 */
    }
  }

  namespace.earlyUx = {
    start,
    stop,
    writeSnapshot,
    readSnapshot,
    updateSettings,
    syncCustomBackground,
    refreshCustomBackground,
    rescueStuckVisibility,
    decorateClassProfileRows,
    writeClassProfileBadgeCache
  };
  globalThis.UnipaExt = namespace;

  // document_start で即座に開始する (DOMが無い環境では開始しない)
  if (typeof document !== "undefined") namespace.earlyUx.start();
})();
