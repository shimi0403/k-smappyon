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
  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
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
  // スマートモードON時に方針として切り替える設定 (ON/OFF どちらもユーザー変更で上書きできる)。
  const SMART_PRESET_ON = "portalConsolidationEnabled";
  const SMART_PRESET_OFF = ["dashboardEnabled", "portalCleanupEnabled"];

  // 2026-10-23 配布プリセット: 更新後1回だけ、ユーザーの設定値に関係なく推奨設定を上書きする。
  // 既存ユーザー (2.3以前から更新) に対して一度だけ適用し、以降はユーザーの変更を尊重する。
  const STARTUP_PRESET_FLAG = "startupPreset20261023Migrated";
  function applyStartupPreset(settings, defaults) {
    if (!settings || settings[STARTUP_PRESET_FLAG] === true) return false;
    const preset = namespace.constants?.startupPreset20261023;
    if (!preset) {
      settings[STARTUP_PRESET_FLAG] = true;
      return false;
    }
    Object.entries(preset).forEach(([key, value]) => {
      if (defaults && !(key in defaults)) return; // 廃止キーは復活させない
      settings[key] = value;
    });
    settings[STARTUP_PRESET_FLAG] = true;
    return true;
  }

  // スマートモードの方針を適用する (統合=ON / ダッシュボード・サブポータル削除=OFF)。
  // 返り値は画面側の入力で上書きさせない値 (切替時のみ使う)。
  function applySmartPreset(next, patched) {
    const forced = {};
    if (!patched(SMART_PRESET_ON)) {
      next[SMART_PRESET_ON] = true;
      forced[SMART_PRESET_ON] = true;
    }
    SMART_PRESET_OFF.forEach((key) => {
      if (patched(key)) return;
      next[key] = false;
      forced[key] = false;
    });
    return forced;
  }

  // スマートモード (重要タブ統合) と「設定の固定」(公式表示のロック) の共通算出処理。
  // storage.setSettings と popup の保存処理の両方から使う (二重実装の分裂防止)。
  // stored: 現在の保存値 / defaults: 既定値 / smartMode: 次=ONかOFF
  // lockVisible: 「設定の固定」ONか (未指定なら保存値から判定)
  // patch: 併存する変更 (任意) / snapshot: OFF時の復元元スナップショット ({values} 形式、任意)
  // 返り値: { next, lockedKeys, forced, snapshotKey, snapshotData, snapshotRemove, restoredKeys }
  //   next      : 保存する値 (固定は含まない = ユーザー選択を保持)
  //   lockedKeys: 「設定の固定」で入力できなくするキー (値は変えない)
  //   forced    : 画面側の入力で上書きさせない値 (スマートモード切替時など)
  function computeSmartSettings(context = {}) {
    const { lockedVisibleSettingKeys = [], storageKeys = {} } = namespace.constants || {};
    const snapshotKey = storageKeys.smartModeSnapshot || "unipa.settings.smart-snapshot";
    const stored = context.stored || {};
    const defaults = context.defaults || {};
    const patch = context.patch || null;
    const withDefaults = { ...defaults, ...stored };
    const wasSmart = stored.smartModeEnabled !== undefined ? stored.smartModeEnabled !== false : defaults.smartModeEnabled !== false;
    const smartMode = context.smartMode !== undefined ? context.smartMode !== false : wasSmart;
    const next = { ...withDefaults, ...(patch || {}) };
    const forced = {};
    const restoredKeys = [];
    let snapshotData = null;
    let snapshotRemove = false;
    const patched = (key) => Boolean(patch) && Object.prototype.hasOwnProperty.call(patch, key);
    // 旧仕様 (スマートモードが統合を強制) の移行: 一度だけ方針を適用する。
    // 以後はユーザーの選択 (トグル) をそのまま尊重する。
    if (smartMode && withDefaults.smartModePresetMigrated !== true) {
      next.smartModePresetMigrated = true;
      applySmartPreset(next, patched);
    }
    // 旧仕様 (スマートモードが「設定の固定」を強制ON) の移行: 一度だけ解除する。
    // 以後は「設定の固定」トグルの選択をそのまま使う。
    if (withDefaults.lockResetMigrated !== true) {
      next.lockResetMigrated = true;
      if (!patched("lockOfficialSettings")) next.lockOfficialSettings = false;
    }
    // 「設定の固定」ONのあいだ 公式の表示トグルの入力だけロックする (値は保持する)。
    const lockVisible = context.lockVisible !== undefined ? context.lockVisible !== false : next.lockOfficialSettings !== false;
    const lockedKeys = lockVisible ? [...lockedVisibleSettingKeys] : [];
    if (!wasSmart && smartMode) {
      // ONにした瞬間の値を保存しておく (OFF時に戻す)。
      const values = {};
      [SMART_PRESET_ON, ...SMART_PRESET_OFF].forEach((key) => { values[key] = withDefaults[key]; });
      snapshotData = { values, savedAt: new Date().toISOString() };
      Object.assign(forced, applySmartPreset(next, patched));
    }
    if (wasSmart && !smartMode) {
      const values = context.snapshot?.values || null;
      if (values) {
        // 旧形式のスナップショット (公式表示トグルを含む) は巻き戻さない。
        [SMART_PRESET_ON, ...SMART_PRESET_OFF].forEach((key) => {
          if (!(key in values) || patched(key)) return;
          next[key] = values[key];
          restoredKeys.push(key);
        });
        snapshotRemove = true;
      }
    }
    // 旧仕様 (スマートモードが「設定の固定」を強制ON) の移行は上で済んでいる。
    next.smartModeEnabled = smartMode;
    return { next, lockedKeys, forced, snapshotKey, snapshotData, snapshotRemove, restoredKeys };
  }

  namespace.utils = {
    normalizeText,
    normalizeKey,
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
    applyStartupPreset,
    computeSmartSettings
  };
  globalThis.UnipaExt = namespace;
})();
