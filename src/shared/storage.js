(function () {
  const namespace = globalThis.UnipaExt || {};
  function getChromeStorage() {
    if (!globalThis.chrome || !chrome.storage || !chrome.storage.local) {
      return null;
    }
    return chrome.storage.local;
  }
  function isContextInvalidated(error) {
    return error && typeof error.message === "string" && error.message.includes("Extension context invalidated");
  }
  function read(keys) {
    const storage = getChromeStorage();
    if (!storage) {
      return Promise.resolve({});
    }
    return storage.get(keys).catch((error) => {
      if (isContextInvalidated(error)) {
        return {};
      }
      throw error;
    });
  }
  function write(items) {
    const storage = getChromeStorage();
    if (!storage) {
      return Promise.resolve();
    }
    return storage.set(items).catch((error) => {
      if (isContextInvalidated(error)) {
        return;
      }
      throw error;
    });
  }
  function remove(keys) {
    const storage = getChromeStorage();
    if (!storage) {
      return Promise.resolve();
    }
    return storage.remove(keys).catch((error) => {
      if (isContextInvalidated(error)) {
        return;
      }
      throw error;
    });
  }
  function stableHash(value) {
    let hash = 5381;
    const input = String(value || "");
    for (let index = 0; index < input.length; index += 1) {
      hash = (hash * 33) ^ input.charCodeAt(index);
    }
    return (hash >>> 0).toString(36);
  }
  function getSettings() {
    const { storageKeys, defaults } = namespace.constants;
    // 2.2で自動遷移を既定オフに統一。更新時のみ1回だけ既存の自動開始設定をoffへ落とす。
    // (以降はpopupでの再選択が効く。バックアップ復元で復活しても再度1回だけ落とす)
    const AUTO_REFRESH_OFF_FLAG = "autoRefreshModeOffMigrated20261021";
    return read(storageKeys.settings).then(async (result) => {
      const stored = { ...(result[storageKeys.settings] || {}) };
      let modeMigrated = false;
      if (stored.autoQuestionnaireRefreshMode && stored.autoQuestionnaireRefreshMode !== "off" && stored[AUTO_REFRESH_OFF_FLAG] !== true) {
        stored.autoQuestionnaireRefreshMode = "off";
        stored[AUTO_REFRESH_OFF_FLAG] = true;
        modeMigrated = true;
      }
      const plan = namespace.utils.computeSmartSettings({ stored, defaults });
      const settings = plan.next;
      // 2026-10-23 配布プリセット: 更新後1回だけ値を無視して上書きする
      const needsStartupPreset = namespace.utils.applyStartupPreset(settings, defaults) || stored.startupPreset20261023Migrated !== true;
      if (needsStartupPreset) settings.startupPreset20261023Migrated = true;
      // 移行フラグ (スマートモード方針 / 設定の固定の解除) はここで保存する
      const needsPreset = plan.next.smartModePresetMigrated === true && stored.smartModePresetMigrated !== true;
      const needsLockReset = plan.next.lockResetMigrated === true && stored.lockResetMigrated !== true;
      if (needsPreset || needsLockReset || modeMigrated || needsStartupPreset) {
        await write({ [storageKeys.settings]: plan.next });
      }
      return settings;
    });
  }
  function setSettings(patch) {
    const { storageKeys, defaults } = namespace.constants;
    return read([storageKeys.settings, storageKeys.smartModeSnapshot || "unipa.settings.smart-snapshot"]).then(async (result) => {
      const stored = { ...(result[storageKeys.settings] || {}) };
      const snapshot = result[storageKeys.smartModeSnapshot || "unipa.settings.smart-snapshot"] || null;
      const plan = namespace.utils.computeSmartSettings({ stored, defaults, smartMode: patch?.smartModeEnabled, patch, snapshot });
      const jobs = [];
      if (plan.snapshotData) jobs.push(write({ [plan.snapshotKey]: plan.snapshotData }));
      if (plan.snapshotRemove) jobs.push(remove(plan.snapshotKey));
      await Promise.all(jobs);
      await write({ [storageKeys.settings]: plan.next });
      return plan.next;
    });
  }
  function sendMessage(message) {
    if (!globalThis.chrome || !chrome.runtime || !chrome.runtime.sendMessage) {
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(message, (response) => {
        if (chrome.runtime.lastError) {
          resolve(null);
          return;
        }
        resolve(response || null);
      });
    });
  }
  namespace.storage = {
    read,
    write,
    remove,
    stableHash,
    getSettings,
    setSettings,
    sendMessage
  };
  globalThis.UnipaExt = namespace;
})();
