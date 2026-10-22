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
  // スマートモード (重要タブ統合) と「設定の固定」(公式表示の固定) の共通算出処理。
  // storage.setSettings と popup の保存処理の両方から使う (二重実装の分裂防止)。
  // stored: 現在の保存値 / defaults: 既定値 / smartMode: 次=ONかOFF
  // lockVisible: 「設定の固定」ONか (未指定なら保存値から判定)
  // patch: 併存する変更 (任意) / snapshot: OFF時の復元元スナップショット ({values} 形式、任意)
  // 返り値: { next, locked, forced, snapshotKey, snapshotData, snapshotRemove, restoredKeys }
  //   locked : 固定する設定 (設定の固定ONのあいだ 公式の表示トグル一式)
  //   forced : 画面側の入力で上書きさせない値 (スマートモード切替時の統合など)
  function computeSmartSettings(context = {}) {
    const { lockedVisibleSettings: lockedVisible = {}, storageKeys = {} } = namespace.constants || {};
    const snapshotKey = storageKeys.smartModeSnapshot || "unipa.settings.smart-snapshot";
    const stored = context.stored || {};
    const defaults = context.defaults || {};
    const patch = context.patch || null;
    const withDefaults = { ...defaults, ...stored };
    const wasSmart = stored.smartModeEnabled !== undefined ? stored.smartModeEnabled !== false : defaults.smartModeEnabled !== false;
    const smartMode = context.smartMode !== undefined ? context.smartMode !== false : wasSmart;
    const next = { ...withDefaults, ...(patch || {}) };
    // 「設定の固定」ONのあいだ 公式の表示トグルだけを固定する (他の設定は固定しない)。
    const lockVisible = context.lockVisible !== undefined ? context.lockVisible !== false : withDefaults.lockOfficialSettings !== false;
    const locked = lockVisible ? { ...lockedVisible } : {};
    const forced = {};
    const restoredKeys = [];
    let snapshotData = null;
    let snapshotRemove = false;
    const patched = (key) => Boolean(patch) && Object.prototype.hasOwnProperty.call(patch, key);
    if (!wasSmart && smartMode) {
      // ONにした瞬間の統合値を保存しておく (OFF時に戻す)。
      snapshotData = {
        values: { portalConsolidationEnabled: withDefaults.portalConsolidationEnabled },
        savedAt: new Date().toISOString()
      };
      // スマートモードON = 重要タブに課題・アンケートを統合する。
      if (!patched("portalConsolidationEnabled")) {
        next.portalConsolidationEnabled = true;
        forced.portalConsolidationEnabled = true;
      }
    }
    if (wasSmart && !smartMode) {
      const values = context.snapshot?.values || null;
      if (values) {
        // 旧形式のスナップショット (公式表示トグルを含む) は巻き戻さない。
        if ("portalConsolidationEnabled" in values && !patched("portalConsolidationEnabled")) {
          next.portalConsolidationEnabled = values.portalConsolidationEnabled;
          restoredKeys.push("portalConsolidationEnabled");
        }
        snapshotRemove = true;
      }
    }
    // 旧仕様 (スマートモードが統合を強制) の移行: 一度だけ統合をONにする。
    // 以後はユーザーの選択 (トグル) をそのまま尊重する。
    if (smartMode && withDefaults.smartIntegrationMigrated !== true) {
      next.smartIntegrationMigrated = true;
      if (!patched("portalConsolidationEnabled")) next.portalConsolidationEnabled = true;
    }
    next.smartModeEnabled = smartMode;
    return { next, locked, forced, snapshotKey, snapshotData, snapshotRemove, restoredKeys };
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
