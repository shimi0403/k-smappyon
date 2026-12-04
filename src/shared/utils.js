(function () {
  const namespace = globalThis.UnipaExt || {};
  function normalizeText(text) {
    return String(text || "").replace(/\s+/g, " ").trim();
  }
  function normalizeKey(value) {
    return String(value || "").normalize("NFKC").replace(/[\s　]+/g, "").toLowerCase();
  }
  // DOM生成の共通ヘルパー (dashboard / wizard / outage drafts で重複していたもの)。
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function button(text, className, handler) {
    const node = el("button", className, text);
    node.type = "button";
    node.addEventListener("click", handler);
    return node;
  }
  function createSvgIcon(paths, { className = "", size = 16, strokeWidth = 2, extension = false } = {}) {
    if (typeof document?.createElementNS !== "function") return null;
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", String(size));
    svg.setAttribute("height", String(size));
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", String(strokeWidth));
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    if (className) svg.setAttribute("class", className);
    if (extension) svg.dataset.unipaExtension = "true";
    (paths || []).forEach((d) => {
      const path = document.createElementNS(ns, "path");
      path.setAttribute("d", d);
      svg.appendChild(path);
    });
    return svg;
  }
  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
  const GENERIC_COURSE_PATTERN = /^(?:授業利用アンケート|学生向けアンケート|アンケート|授業評価)$/;
  function isGenericCourseLabel(value) {
    const norm = normalizeKey(value);
    return !norm || GENERIC_COURSE_PATTERN.test(norm);
  }
  function resolveCourseLabel(...candidates) {
    for (const raw of candidates) {
      const value = String(raw || "").trim();
      if (value && !isGenericCourseLabel(value)) return value;
    }
    return "";
  }
  function normalizeTestDate(value) {
    return String(value || "")
      .replace(/[（(][^）)]*[）)]|あと\d+[日時間分秒]+/g, "")
      .replace(/[\s\u3000]+/g, "");
  }
  function getManifestVersion() {
    try {
      return String(globalThis.chrome?.runtime?.getManifest?.()?.version || "");
    } catch (_error) {
      return "";
    }
  }
  // javascript: href付き要素のclick()はCSP違反で遮断されるため、
  // 発火中だけhrefを外して既定動作の遷移を抑止する (紐付きハンドラは通常通り実行される)
  function safeClick(node) {
    if (!node?.click) return;
    const anchor = node.closest?.("a[href^='javascript:' i]");
    if (!anchor) {
      node.click();
      return;
    }
    const href = anchor.getAttribute("href");
    anchor.removeAttribute("href");
    try {
      node.click();
    } finally {
      window.setTimeout(() => {
        try {
          if (anchor.isConnected) anchor.setAttribute("href", href);
        } catch (_error) {}
      }, 0);
    }
  }
  function getJstParts(now) {
    const base = now instanceof Date ? now : new Date();
    const jst = new Date(base.getTime() + 9 * 60 * 60 * 1000);
    return { hour: jst.getUTCHours(), minute: jst.getUTCMinutes() };
  }
  function isJstMaintenanceWindow(now) {
    const { hour } = getJstParts(now);
    return hour >= 2 && hour < 5;
  }
  function countCharacters(value) {
    return Array.from(String(value || "").replace(/\r\n?/g, "\n").trim()).length;
  }
  function normalizeStoredList(value) {
    return Array.isArray(value) ? value : Array.isArray(value?.entries) ? value.entries : [];
  }
  function downloadBlob(filename, blob) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  let debugEnabled = false;
  function setDebugEnabled(value) {
    debugEnabled = value === true;
  }
  function debugLog(scope, message, data) {
    if (debugEnabled !== true) return;
    if (data !== undefined) console.log("[k-smappyon]", `[${scope}]`, message, data);
    else console.log("[k-smappyon]", `[${scope}]`, message);
  }
  // partial-response XMLの読取 (HAR解析で形式確定)。成否・エラー・ViewState更新を抽出。
  function parsePartialResponse(xmlText) {
    const text = String(xmlText || "");
    const errors = [];
    const errorMatches = text.matchAll(/<error[^>]*>([\s\S]*?)<\/error>/g);
    for (const match of errorMatches) {
      const clean = match[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      if (clean) errors.push(clean);
    }
    const viewState = text.match(/<update\b[^>]*\bid=["'][^"']*javax\.faces\.ViewState[^"']*["'][^>]*><!\[CDATA\[([\s\S]*?)\]\]><\/update>/);
    return { ok: errors.length === 0, errors, viewState: viewState ? viewState[1] : "" };
  }
  // ボタンクリック無反応時の予備経路。生フォーム (ViewState・トークン含む) を直接POSTする。
  async function postPartialForm(button) {
    try {
      const form = button?.closest?.("form");
      if (!form) return { ok: false, reason: "no-form" };
      const sourceId = button.id || button.name;
      if (!sourceId) return { ok: false, reason: "no-source" };
      const data = new FormData(form);
      data.set("javax.faces.partial.ajax", "true");
      data.set("javax.faces.source", sourceId);
      if (!data.has("javax.faces.partial.execute")) data.set("javax.faces.partial.execute", form.id || "@form");
      const response = await fetch(form.action || location.href, { method: "POST", body: data, credentials: "same-origin" });
      const text = await response.text();
      const parsed = parsePartialResponse(text);
      if (parsed.viewState) {
        form.querySelectorAll('input[name="javax.faces.ViewState"]').forEach((input) => {
          input.value = parsed.viewState;
        });
      }
      const hasSystemError = /<(?:title|h[12])[^>]*>[^<]*(?:エラー|Error Page|Exception)/i.test(text)
        || /class="[^"]*(?:ui-messages-error|errMessage)[^"]*"/i.test(text);
      return { ok: response.ok && parsed.ok && !hasSystemError, status: response.status, errors: parsed.errors };
    } catch (error) {
      return { ok: false, reason: error?.message || String(error) };
    }
  }
  // 「設定の固定」(公式表示のロック) の共通算出処理。
  // storage.setSettings と popup の保存処理の両方から使う。
  function computeSmartSettings(context = {}) {
    const { lockedVisibleSettingKeys = [] } = namespace.constants || {};
    const stored = context.stored || {};
    const defaults = context.defaults || {};
    const patch = context.patch || null;
    const withDefaults = { ...defaults, ...stored };
    const next = { ...withDefaults, ...(patch || {}) };
    const patched = (key) => Boolean(patch) && Object.prototype.hasOwnProperty.call(patch, key);
    // 旧仕様 (スマートモードが「設定の固定」を強制ON) の移行: 一度だけ解除する。
    // 以後は「設定の固定」トグルの選択をそのまま使う。
    if (withDefaults.lockResetMigrated !== true) {
      next.lockResetMigrated = true;
      if (!patched("lockOfficialSettings")) next.lockOfficialSettings = false;
    }
    delete next.smartModeEnabled;
    delete next.smartModePresetMigrated;
    const lockVisible = context.lockVisible !== undefined ? context.lockVisible !== false : next.lockOfficialSettings !== false;
    const lockedKeys = lockVisible ? [...lockedVisibleSettingKeys] : [];
    return { next, lockedKeys };
  }

  function isElementHidden(el) {
    if (!el || typeof el !== "object") return false;
    if (el.hidden === true || el.getAttribute?.("aria-hidden") === "true") return true;
    if (el.style?.display === "none" || el.style?.visibility === "hidden") return true;
    if (el.classList?.contains?.("ui-helper-hidden") || el.classList?.contains?.("ui-hidden-container")) return true;
    try {
      if (typeof getComputedStyle === "function" && typeof Element !== "undefined" && el instanceof Element) {
        const cs = getComputedStyle(el);
        if (cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0") return true;
      }
    } catch (_error) {}
    return false;
  }

  function getErrorShellText(doc = document) {
    if (!doc) return "";
    const errEl = doc.getElementById?.("errForm") || null;
    if (errEl) {
      if (isElementHidden(errEl)) return "";
      return normalizeText(typeof errEl.innerText === "string" ? errEl.innerText : (errEl.textContent || ""));
    }
    const hasNav = Boolean(
      doc.getElementById?.("headerForm") ||
      doc.getElementById?.("menuForm") ||
      doc.getElementById?.("mainMenu") ||
      doc.getElementById?.("portalSupport") ||
      doc.getElementById?.("portalDate") ||
      doc.getElementById?.("funcContent")
    );
    const isErrorTitle = /error\s*page|エラーページ|エラー/i.test(String(doc.title || ""));
    if (hasNav && !isErrorTitle) return "";
    if (!doc.body || isElementHidden(doc.body)) return "";
    return normalizeText(typeof doc.body.innerText === "string" ? doc.body.innerText : (doc.body.textContent || ""));
  }

  function hasConflictErrorInDocument(doc = document) {
    return /別の画面で操作|他の画面で操作|別画面で操作/.test(getErrorShellText(doc));
  }

  namespace.utils = {
    normalizeText,
    normalizeKey,
    isGenericCourseLabel,
    resolveCourseLabel,
    normalizeTestDate,
    createSvgIcon,
    getManifestVersion,
    el,
    button,
    sleep,
    safeClick,
    getJstParts,
    isJstMaintenanceWindow,
    downloadBlob,
    countCharacters,
    normalizeStoredList,
    setDebugEnabled,
    debugLog,
    postPartialForm,
    computeSmartSettings,
    isElementHidden,
    getErrorShellText,
    hasConflictErrorInDocument,
    isExtensionNode: (node) => {
      if (!node) return false;
      const element = node.nodeType === 1 ? node : node.parentElement;
      return Boolean(element?.closest?.("[data-unipa-extension], [data-unipa-cp-part], #unipa-learning-dashboard, #unipa-update-wizard, #unipa-material-download, #unipa-material-group-dialog, #unipa-syllabus-refine, #unipa-syllabus-deep"));
    },
    isExtensionMutationOnly: (mutations, { ignoreHoverFocus = false } = {}) => {
      const isExt = namespace.utils.isExtensionNode;
      const transient = new Set(["ui-state-hover", "ui-state-focus"]);
      return (mutations || []).every((mutation) => {
        if (isExt(mutation.target)) return true;
        if (mutation.type === "childList") {
          const nodes = [...(mutation.addedNodes || []), ...(mutation.removedNodes || [])];
          return !nodes.length || nodes.every((node) => node.nodeType !== 1 || isExt(node));
        }
        if (ignoreHoverFocus && mutation.type === "attributes" && mutation.attributeName === "class" && typeof mutation.oldValue === "string") {
          const prev = new Set(mutation.oldValue.split(/\s+/).filter(Boolean));
          const clsAttr = mutation.target?.getAttribute?.("class");
          const rawNext = typeof clsAttr === "string"
            ? clsAttr
            : (typeof mutation.target?.className === "string" ? mutation.target.className : String(mutation.target?.className?.baseVal || ""));
          const next = new Set(rawNext.split(/\s+/).filter(Boolean));
          for (const cls of prev) if (!next.has(cls) && !transient.has(cls)) return false;
          for (const cls of next) if (!prev.has(cls) && !transient.has(cls)) return false;
          return true;
        }
        return false;
      });
    },
    getObserveBodyRoot: (doc = document) => doc?.body || doc?.documentElement || null
  };
  globalThis.UnipaExt = namespace;
})();
