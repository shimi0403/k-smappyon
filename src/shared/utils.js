(function () {
  const namespace = globalThis.UnipaExt || {};
  function normalizeText(text) {
    return String(text || "").replace(/\s+/g, " ").trim();
  }
  function normalizeKey(value) {
    return String(value || "").normalize("NFKC").replace(/[\s　]+/g, "").toLowerCase();
  }
  // javascript: href付き要素のclick()はCSP違反で遮断されるため、
  // 発火中だけhrefを外して既定動作の遷移を抑止する (紐付きハンドラは通常通り実行される)
  function safeClick(node) {
    if (!node?.click) return;
    const anchor = node.closest?.("a[href^='javascript:']");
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
  function pad2(value) {
    return String(value).padStart(2, "0");
  }
  function formatDateTime(value, options) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      return "";
    }
    const time = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
    if (options && options.includeYear === false) {
      return `${date.getMonth() + 1}/${date.getDate()} ${time}`;
    }
    return `${date.getFullYear()}/${pad2(date.getMonth() + 1)}/${pad2(date.getDate())} ${time}`;
  }
  function getJstParts(now) {
    const base = now instanceof Date ? now : new Date();
    const jst = new Date(base.getTime() + (9 * 60 + base.getTimezoneOffset()) * 60000);
    return { hour: jst.getHours(), minute: jst.getMinutes() };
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
  function setDebugEnabled(value) {
    namespace.debugEnabled = value === true;
  }
  function debugLog(scope, message, data) {
    if (namespace.debugEnabled !== true) return;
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
    const viewState = text.match(/<update id="javax\.faces\.ViewState"[^>]*><!\[CDATA\[([\s\S]*?)\]\]><\/update>/);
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
      const flat = text.replace(/<[^>]+>/g, " ");
      const succeeded = /保存|登録|完了|提出|受付/.test(flat);
      const failed = /エラー|失敗|Exception/.test(flat.slice(0, 4000));
      return { ok: response.ok && parsed.ok && (succeeded || !failed), status: response.status, errors: parsed.errors };
    } catch (error) {
      return { ok: false, reason: error?.message || String(error) };
    }
  }
  // スマートモード (表示固定) の共通算出処理。storage.setSettings と popup の
  // 保存処理の両方から使う (二重実装の分裂防止)。
  // stored: 現在の保存値 / defaults: 既定値 / smartMode: 次=ONかOFF / patch: 併存する変更 (任意)
  // snapshot: OFF時の復元元スナップショット ({values} 形式、任意)
  // 返り値: { next, locked, snapshotKey, snapshotData, snapshotRemove, restoredKeys }
  function computeSmartSettings(context = {}) {
    const {
      lockedVisibleSettings: lockedVisible = {},
      lockedSmartModeSettings: lockedSmart = {},
      storageKeys = {}
    } = namespace.constants || {};
    const snapshotKey = storageKeys.smartModeSnapshot || "unipa.settings.smart-snapshot";
    const stored = context.stored || {};
    const defaults = context.defaults || {};
    const patch = context.patch || null;
    const withDefaults = { ...defaults, ...stored };
    const wasSmart = stored.smartModeEnabled !== undefined ? stored.smartModeEnabled !== false : defaults.smartModeEnabled !== false;
    const smartMode = context.smartMode !== undefined ? context.smartMode !== false : wasSmart;
    const next = { ...withDefaults, ...(patch || {}) };
    // 固定は2系統: 「設定の固定」(独立) と スマートモード (強制ON)。
    const lockVisible = withDefaults.lockOfficialSettings !== false;
    const lockedKeys = { ...lockedVisible, ...lockedSmart };
    const lockedEnabled = { ...(lockVisible ? lockedVisible : {}), ...(smartMode ? lockedSmart : {}) };
    Object.keys(lockedKeys).forEach((key) => {
      if (smartMode && (!patch || !(key in patch))) next[key] = stored[key] !== undefined ? stored[key] : defaults[key];
    });
    next.smartModeEnabled = smartMode;
    // スマートモードONのときは「設定の固定」も強制ON
    if (smartMode) next.lockOfficialSettings = true;
    const restoredKeys = [];
    let snapshotData = null;
    let snapshotRemove = false;
    if (!wasSmart && smartMode) {
      // ONにした瞬間の表示値を保存しておく (OFF時に戻す)。locked適用前の値。
      const values = {};
      Object.keys(lockedKeys).forEach((key) => { values[key] = withDefaults[key]; });
      snapshotData = { values, savedAt: new Date().toISOString() };
    }
    if (wasSmart && !smartMode) {
      const values = context.snapshot?.values || null;
      if (values) {
        Object.entries(values).forEach(([key, value]) => { next[key] = value; });
        restoredKeys.push(...Object.keys(values));
        snapshotRemove = true;
      }
    }
    // スマートモード=false のときは スマートモード系が外れる (設定の固定は独立)。
    return { next, locked: lockedEnabled, snapshotKey, snapshotData, snapshotRemove, restoredKeys };
  }

  namespace.utils = {
    normalizeText,
    normalizeKey,
    safeClick,
    formatDateTime,
    getJstParts,
    isJstMaintenanceWindow,
    downloadBlob,
    countCharacters,
    normalizeStoredList,
    setDebugEnabled,
    debugLog,
    parsePartialResponse,
    postPartialForm,
    computeSmartSettings
  };
  globalThis.UnipaExt = namespace;
})();
