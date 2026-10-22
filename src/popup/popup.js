(() => {
  "use strict";

  const SETTINGS_KEY = "unipa.settings";
  const SNAPSHOT_KEY = globalThis.UnipaExt?.constants?.storageKeys?.smartModeSnapshot || "unipa.settings.smart-snapshot";
  const defaults = Object.freeze({ ...(globalThis.UnipaExt?.constants?.defaults || {}) });
  const BACKUP_KEYS = [
    SETTINGS_KEY, "unipa.bulletin.read",
    "revertedTasks", "submittedCache"
  ];
  const settingIds = Object.keys(defaults).filter((id) => document.getElementById(id));
  let saveTimer = null;
  let loadedExtensionEnabled = true;
  let previousPopupTab = "home";
  const $ = (id) => document.getElementById(id);

  function clampNumber(value, min, max, fallback) {
    const number = Number(value);
    return Math.min(max, Math.max(min, Number.isFinite(number) ? number : fallback));
  }

  function setMessage(text, error = false) {
    const element = $("message");
    if (!element) return;
    element.textContent = text;
    element.classList.toggle("is-error", error);
  }





  function renderExtensionState(enabled) {
    loadedExtensionEnabled = enabled !== false;
    const status = $("extensionStatusText");
    const input = $("extensionEnabled");
    if (input) {
      input.checked = loadedExtensionEnabled;
      input.setAttribute("aria-label", loadedExtensionEnabled ? "k-smappyonをOFFにする" : "k-smappyonをONにする");
    }
    if (status) status.textContent = loadedExtensionEnabled ? "ON" : "OFF";
    document.body.classList.toggle("is-extension-disabled", !loadedExtensionEnabled);
  }

  // popup自身にもテーマ属性を付与 (popup.cssのmodernスコープ用)
  // 拡張が無効のときはダークにしない (サイトと表示を揃える)
  // modernUiEnabled (サイト側のUI) とは独立に、設定画面は常にテーマ指定 (themeMode) に従う
  function applyPopupTheme(settings) {
    const themeUtils = globalThis.UnipaExt?.themeUtils;
    if (!themeUtils || !document.body) return;
    const prefersDark = Boolean(window.matchMedia?.("(prefers-color-scheme: dark)")?.matches);
    themeUtils.applyThemeAttributes(
      document.body,
      { ...settings, modernUiEnabled: true },
      prefersDark
    );
  }

  // system 追従: OSの配色設定が変わったら切り替える
  function bindPopupSchemeListener(settings) {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener?.("change", () => {
      if (String(settings?.themeMode || "system") !== "system") return;
      applyPopupTheme(settings);
    });
  }

  function isFullPageView() {
    return new URLSearchParams(location.search).get("view") === "full" || window.matchMedia("(min-width: 860px)").matches;
  }

  function expandAllSections() {
    document.querySelectorAll("details.settings-section").forEach((section) => {
      section.open = true;
    });
  }

  function initializeViewMode() {
    const full = isFullPageView();
    document.body.classList.toggle("is-full-page", full);
    if ($("openFullSettingsButton")) $("openFullSettingsButton").hidden = full;
    // 「ポップアップ表示」は全画面設定から開くときだけ出す
    // (ツールバーのボタンから開いた場合は本身就是ポップアップなので出さない)
    const viaFullView = new URLSearchParams(location.search).get("view") === "full";
    if ($("openPopupButton")) $("openPopupButton").hidden = !viaFullView;
    // 全画面設定では項目をすべて開いて確認しやすくする
    if (full) expandAllSections();
  }

  async function openFullSettings() {
    await chrome.runtime.openOptionsPage();
    if (!isFullPageView()) window.close();
  }

  async function openPopupView() {
    if (chrome.action?.openPopup) {
      try {
        await chrome.action.openPopup();
        if (isFullPageView()) window.close();
        return;
      } catch (_error) {
        // Fall through to an instruction for older Chrome versions.
      }
    }
    setMessage("ツールバーのk-smappyonアイコンを押すとポップアップを開けます。");
  }

  function readControl(id) {
    const input = $(id);
    if (!input) return defaults[id];
    if (typeof defaults[id] === "boolean") return input.checked;
    if (typeof defaults[id] === "number") return Number(input.value);
    return input.value;
  }

  // 「設定の固定」で入力できなくする項目 (値はそのまま使う)。
  function applyLockState(lockedKeys) {
    const locked = new Set(lockedKeys || []);
    settingIds.forEach((id) => {
      const input = $(id);
      if (!input) return;
      const isLocked = locked.has(id);
      input.disabled = isLocked;
      input.closest("label")?.classList.toggle("is-locked", isLocked);
    });
  }

  // 保存済みの値を画面へ反映する (入力中の欄は上書きしない)。
  function renderSettings(settings, lockedKeys) {
    settingIds.forEach((id) => {
      const input = $(id);
      if (!input) return;
      if (document.activeElement === input) return;
      if (typeof settings[id] === "boolean") input.checked = settings[id];
      else if (settings[id] !== undefined) input.value = settings[id];
    });
    applyLockState(lockedKeys);
  }

  async function notifySettingsChanged() {
    await syncActionIcon();
    await chrome.runtime.sendMessage({ type: "UNIPA_SETTINGS_CHANGED" }).catch(() => null);
    const tabs = await chrome.tabs.query({ url: "*://ksmapy.kokugakuin.ac.jp/*" });
    await Promise.allSettled(tabs.filter((tab) => tab.id != null).map((tab) => chrome.tabs.sendMessage(tab.id, { type: "SETTINGS_UPDATED" })));
  }

  async function syncActionIcon() {
    // chrome://extensions 表示は manifest の icons（静的）で切替不可。ツールバーのみ setIcon で切替。
    try {
      const result = await chrome.storage.local.get(SETTINGS_KEY);
      const settings = { ...defaults, ...(result[SETTINGS_KEY] || {}) };
      const enabled = settings.extensionEnabled !== false;
      const size = (n) => `icons/${enabled ? "active" : "inactive"}/icon-${n}.png`;
      await chrome.action.setIcon({ path: { 16: size(16), 32: size(32), 48: size(48), 128: size(128) } });
      await chrome.action.setTitle({ title: enabled ? "k-smappyon（ON）" : "k-smappyon（OFF）" });
    } catch (_error) {}
  }

  async function saveSettings() {
    clearTimeout(saveTimer);
    const result = await chrome.storage.local.get(SETTINGS_KEY);
    const stored = result[SETTINGS_KEY] || {};
    const wasSmart = stored.smartModeEnabled !== false;
    const smartMode = readControl("smartModeEnabled") !== false;
    const lockVisible = readControl("lockOfficialSettings") !== false;
    // スナップショット取得・復元・ロックは utils.computeSmartSettings に一本化 (popup専用ロジック廃止)。
    const snapResult = await chrome.storage.local.get(SNAPSHOT_KEY);
    const plan = globalThis.UnipaExt?.utils?.computeSmartSettings?.({
      stored, defaults, smartMode, lockVisible, snapshot: snapResult[SNAPSHOT_KEY] || null
    }) || { next: { ...defaults, ...stored, smartModeEnabled: smartMode }, lockedKeys: [], forced: {}, restoredKeys: [], snapshotData: null, snapshotRemove: false };
    const current = plan.next;
    if (plan.snapshotData) await chrome.storage.local.set({ [plan.snapshotKey]: plan.snapshotData });
    if (plan.snapshotRemove) await chrome.storage.local.remove(plan.snapshotKey).catch(() => null);
    const restored = new Set(plan.restoredKeys);
    const lockedIds = new Set(plan.lockedKeys || []);
    const forcedIds = new Set(Object.keys(plan.forced || {}));
    settingIds.forEach((id) => {
      if (lockedIds.has(id)) return;
      if (forcedIds.has(id)) return;
      if (restored.has(id)) return;
      current[id] = readControl(id);
    });
    current.smartModeEnabled = smartMode;
    current.keepaliveIntervalMinutes = clampNumber(current.keepaliveIntervalMinutes, 5, 30, defaults.keepaliveIntervalMinutes);
    current.autosaveInterval = clampNumber(current.autosaveInterval, 10, 300, defaults.autosaveInterval);
    current.attendanceMinimumRate = clampNumber(current.attendanceMinimumRate, 1, 100, defaults.attendanceMinimumRate);
    current.defaultClassSessions = clampNumber(current.defaultClassSessions, 1, 40, defaults.defaultClassSessions);
    current.uiScale = clampNumber(current.uiScale, 75, 115, defaults.uiScale);
    await chrome.storage.local.set({ [SETTINGS_KEY]: current });
    renderExtensionState(current.extensionEnabled !== false);
    applyPopupTheme(current);
    // 「設定の固定」のON/OFF をすぐ反映する (再読込なしで入力可否が変わる)
    renderSettings(current, plan.lockedKeys);
    await notifySettingsChanged();
    setMessage(current.extensionEnabled === false ? "k-smappyonをOFFにしました" : "設定を保存しました");
    if (wasSmart !== smartMode) {
      setTimeout(() => location.reload(), 300);
    }
  }

  function queueSave(event) {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveSettings, event.target.matches("input[type='text'], input[type='password']") ? 450 : 50);
  }

  async function loadSettings() {
    const result = await chrome.storage.local.get(SETTINGS_KEY);
    const stored = result[SETTINGS_KEY] || {};
    const plan = globalThis.UnipaExt?.utils?.computeSmartSettings?.({ stored, defaults })
      || { next: { ...defaults, ...stored }, lockedKeys: [] };
    const settings = plan.next;
    settingIds.forEach((id) => {
      const input = $(id);
      if (!input) return;
      const eventName = input.matches("input[type='checkbox'], select") ? "change" : "input";
      input.addEventListener(eventName, queueSave);
    });
    // 配布プリセット (更新後1回だけの強制上書き) をpopup単体でも保存して確定させる
    let presetChanged = false;
    try {
      presetChanged = globalThis.UnipaExt?.utils?.applyStartupPreset?.(settings, defaults) === true;
    } catch (_error) {
      presetChanged = false;
    }
    if (presetChanged) await chrome.storage.local.set({ [SETTINGS_KEY]: settings });
    renderSettings(settings, plan.lockedKeys);
    renderExtensionState(settings.extensionEnabled !== false);
    applyPopupTheme(settings);
    bindPopupSchemeListener(settings);
  }

  function downloadJson(filename, value) {
    globalThis.UnipaExt.utils.downloadBlob(filename, new Blob([JSON.stringify(value, null, 2)], { type: "application/json;charset=utf-8" }));
  }

  async function exportBackup() {
    const result = await chrome.storage.local.get(BACKUP_KEYS);
    const settings = { ...(result[SETTINGS_KEY] || {}) };
    const data = { ...result, [SETTINGS_KEY]: settings };
    downloadJson(`unipa-helper-backup-${new Date().toISOString().slice(0, 10)}.json`, {
      schema: "unipa-ui-helper-backup",
      version: 1,
      exportedAt: new Date().toISOString(),
      data
    });
    setMessage("バックアップを書き出しました。パスワードは含まれません。");
  }

  async function exportSettings() {
    const result = await chrome.storage.local.get(SETTINGS_KEY);
    const settings = { ...defaults, ...(result[SETTINGS_KEY] || {}) };
    downloadJson(`k-smappyon-settings-${new Date().toISOString().slice(0, 10)}.json`, {
      schema: "k-smappyon-settings",
      version: 1,
      exportedAt: new Date().toISOString(),
      settings
    });
    setMessage("設定を書き出しました。パスワードは含まれません。");
  }

  async function importSettings(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      let source = null;
      if (parsed?.schema === "k-smappyon-settings" && parsed.settings && typeof parsed.settings === "object") {
        source = parsed.settings;
      } else if (parsed?.schema === "unipa-ui-helper-backup" && parsed.data && typeof parsed.data?.[SETTINGS_KEY] === "object") {
        source = parsed.data[SETTINGS_KEY];
      } else {
        throw new Error("設定ファイルの形式が正しくありません。");
      }
      const settings = { ...defaults, ...source };
      await chrome.storage.local.set({ [SETTINGS_KEY]: settings });
      await notifySettingsChanged();
      setMessage("設定を復元しました");
      setTimeout(() => location.reload(), 500);
    } catch (error) {
      setMessage(error?.message || "設定を復元できませんでした。", true);
    }
  }

  async function importBackup(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (parsed?.schema !== "unipa-ui-helper-backup" || !parsed.data || typeof parsed.data !== "object") throw new Error("バックアップ形式が正しくありません。");
      const allowed = Object.fromEntries(Object.entries(parsed.data).filter(([key]) => BACKUP_KEYS.includes(key)));
      const current = await chrome.storage.local.get(SETTINGS_KEY);
      if (allowed[SETTINGS_KEY]) {
        allowed[SETTINGS_KEY] = {
          ...defaults,
          ...(allowed[SETTINGS_KEY] || {})
        };
      }
      await chrome.storage.local.set(allowed);
      await notifySettingsChanged();
      setMessage("バックアップを復元しました");
      setTimeout(() => location.reload(), 500);
    } catch (error) {
      setMessage(error?.message || "バックアップを復元できませんでした。", true);
    }
  }



  function activatePopupTab(name, focus = false) {
    const tabs = Array.from(document.querySelectorAll("[data-popup-tab]"));
    const panels = Array.from(document.querySelectorAll("[data-popup-panel]"));
    const current = tabs.find((tab) => tab.getAttribute("aria-selected") === "true")?.dataset.popupTab || "home";
    if (name !== current) {
      // 更新情報ポップアップを閉じたときに元のタブへ戻るため、直前のタブを覚える
      previousPopupTab = current;
    }
    tabs.forEach((tab) => {
      const active = tab.dataset.popupTab === name;
      tab.setAttribute("aria-selected", String(active));
      tab.tabIndex = active ? 0 : -1;
      if (active && focus) tab.focus();
    });
    panels.forEach((panel) => { panel.hidden = panel.dataset.popupPanel !== name; });
    // 「更新情報」タブ: 選択した瞬間にポップアップで更新内容を出す
    if (name === "update") openUpdateOverlay();
  }

  function closeUpdateOverlay() {
    const overlay = document.getElementById("unipa-popup-update-overlay");
    if (!overlay) return;
    overlay.remove();
    document.removeEventListener("keydown", closeUpdateOverlayOnEscape, true);
    activatePopupTab(previousPopupTab === "update" ? "home" : previousPopupTab);
  }

  function closeUpdateOverlayOnEscape(event) {
    if (event.key === "Escape") closeUpdateOverlay();
  }

  // 更新内容をポップアップ内に表示する (別タブへ飛ばない)
  function openUpdateOverlay() {
    if (document.getElementById("unipa-popup-update-overlay")) return;
    const overlay = document.createElement("div");
    overlay.id = "unipa-popup-update-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-label", "更新情報");
    const backdrop = document.createElement("div");
    backdrop.className = "update-backdrop";
    const wrap = document.createElement("div");
    wrap.className = "update-frame-wrap";
    const closeButton = document.createElement("button");
    closeButton.type = "button";
    closeButton.className = "update-close";
    closeButton.textContent = "閉じる";
    closeButton.addEventListener("click", closeUpdateOverlay);
    const frame = document.createElement("iframe");
    frame.setAttribute("title", "更新情報");
    frame.src = chrome.runtime.getURL("src/welcome/welcome.html?mode=update&embed=1");
    wrap.append(closeButton, frame);
    overlay.append(backdrop, wrap);
    document.body?.append(overlay);
    document.addEventListener("keydown", closeUpdateOverlayOnEscape, true);
  }

  function installPopupTabs() {
    const tabs = Array.from(document.querySelectorAll("[data-popup-tab]"));
    tabs.forEach((tab, index) => {
      tab.addEventListener("click", () => activatePopupTab(tab.dataset.popupTab));
      tab.addEventListener("keydown", (event) => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        let next = index;
        if (event.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
        if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
        if (event.key === "Home") next = 0;
        if (event.key === "End") next = tabs.length - 1;
        activatePopupTab(tabs[next].dataset.popupTab, true);
      });
    });
  }

  async function clearData() {
    if (!confirm("学習項目・アンケート・出欠・時間割・成績のキャッシュ、操作履歴を削除しますか？設定は残ります。")) return;
    const response = await chrome.runtime.sendMessage({ type: "UNIPA_CLEAR_LOCAL_DATA" }).catch(() => null);
    // 更新案内をもう一度出すため、開いているページへ通知する
    await notifySettingsChanged();
    setMessage(response?.ok ? "キャッシュと履歴を削除しました" : "削除できませんでした", !response?.ok);
  }

  $("clearDataButton").addEventListener("click", clearData);
  $("exportBackupButton")?.addEventListener("click", exportBackup);
  $("importBackupButton")?.addEventListener("click", () => $("backupFileInput")?.click());
  $("backupFileInput")?.addEventListener("change", importBackup);
  $("exportSettingsButton")?.addEventListener("click", exportSettings);
  $("importSettingsButton")?.addEventListener("click", () => $("settingsFileInput")?.click());
  $("settingsFileInput")?.addEventListener("change", importSettings);
  $("openFullSettingsButton")?.addEventListener("click", openFullSettings);
  $("openPopupButton")?.addEventListener("click", openPopupView);
  // 他の設定画面 (ヘッダーの iframe・全画面設定) で設定が変わったときに
  // 開いているままのpopupにも色・値を即時に反映する
  async function reapplySettingsFromStorage() {
    const result = await chrome.storage.local.get(SETTINGS_KEY).catch(() => null);
    if (!result) return;
    const stored = result[SETTINGS_KEY] || {};
    const plan = globalThis.UnipaExt?.utils?.computeSmartSettings?.({ stored, defaults })
      || { next: { ...defaults, ...stored }, lockedKeys: [] };
    renderSettings(plan.next, plan.lockedKeys);
    renderExtensionState(plan.next.extensionEnabled !== false);
    applyPopupTheme(plan.next);
  }
  if (chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes[SETTINGS_KEY]) reapplySettingsFromStorage();
    });
  }
  if (chrome.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((message) => {
      if (message?.type === globalThis.UnipaExt?.constants?.messages?.settingsChanged) reapplySettingsFromStorage();
      return false;
    });
  }
  function syncUiScaleLabel() {
    const input = $("uiScale");
    const label = $("uiScaleValue");
    if (input && label) label.textContent = `${input.value}%`;
  }
  document.addEventListener("input", (event) => {
    if (event.target?.id === "uiScale") syncUiScaleLabel();
  });
  initializeViewMode();
  installPopupTabs();
  loadSettings().then(() => syncUiScaleLabel());
})();
