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
  // 2.2で自動遷移を既定オフ、2.3で左パネル自動展開を既定ONへ移行した1回限りの記録フラグ。
  // 手動保存・プリセット適用時にも立て、新規ユーザーの初回変更が getSettings() で巻き戻るのを防ぐ。
  const AUTO_REFRESH_OFF_FLAG = "autoRefreshModeOffMigrated20261021";
  const CP_AUTO_EXPAND_ON_FLAG = "cpAutoExpandOnMigrated20261118";

  function withMigrationFlags(settings) {
    return {
      ...(settings || {}),
      [AUTO_REFRESH_OFF_FLAG]: true,
      [CP_AUTO_EXPAND_ON_FLAG]: true
    };
  }

  function getSettings() {
    const { storageKeys, defaults } = namespace.constants;
    return read(storageKeys.settings).then(async (result) => {
      const stored = { ...(result[storageKeys.settings] || {}) };
      const hasStored = Object.keys(result?.[storageKeys.settings] || {}).length > 0;
      let modeMigrated = false;
      if (stored.autoQuestionnaireRefreshMode && stored.autoQuestionnaireRefreshMode !== "off" && stored[AUTO_REFRESH_OFF_FLAG] !== true) {
        stored.autoQuestionnaireRefreshMode = "off";
        stored[AUTO_REFRESH_OFF_FLAG] = true;
        modeMigrated = true;
      }
      let autoExpandMigrated = false;
      if (hasStored && stored.classProfileAutoExpandEnabled === false && stored[CP_AUTO_EXPAND_ON_FLAG] !== true) {
        stored.classProfileAutoExpandEnabled = true;
        stored[CP_AUTO_EXPAND_ON_FLAG] = true;
        autoExpandMigrated = true;
      }
      const plan = namespace.utils.computeSmartSettings({ stored, defaults });
      const settings = plan.next;
      // 既存設定があるユーザーのみ旧移行フラグを確定 (新規ユーザーのストレージを無断で汚さない)
      const needsLockReset = plan.next.lockResetMigrated === true && stored.lockResetMigrated !== true;
      if (hasStored && (needsLockReset || modeMigrated || autoExpandMigrated)) {
        await write({ [storageKeys.settings]: plan.next });
      }
      return settings;
    });
  }
  function setSettings(patch) {
    const { storageKeys, defaults } = namespace.constants;
    return read(storageKeys.settings).then(async (result) => {
      const stored = { ...(result[storageKeys.settings] || {}) };
      const plan = namespace.utils.computeSmartSettings({ stored, defaults, patch });
      const next = withMigrationFlags(plan.next);
      await write({ [storageKeys.settings]: next });
      return next;
    });
  }
  async function applyPreset(presetId, overrides) {
    const { storageKeys } = namespace.constants;
    const bag = await read(storageKeys.settings);
    const stored = bag?.[storageKeys.settings] || {};
    const applied = namespace.utils.applyPreset(stored, presetId, overrides);
    if (!applied) return null;
    const next = withMigrationFlags(applied);
    await write({ [storageKeys.settings]: next });
    return next;
  }
  function sendMessage(message, options = {}) {
    if (!globalThis.chrome || !chrome.runtime || !chrome.runtime.sendMessage) {
      return Promise.resolve(null);
    }
    const timeoutMs = Number.isFinite(Number(options?.timeoutMs)) ? Number(options.timeoutMs) : 2500;
    const maxRetries = Number.isFinite(Number(options?.retries)) ? Math.max(0, Number(options.retries)) : 1;
    const sendOnce = () => new Promise((resolve) => {
      let settled = false;
      const done = (value, retryable = false) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ value, retryable });
      };
      const timer = timeoutMs > 0 ? setTimeout(() => done(null, false), timeoutMs) : null;
      try {
        chrome.runtime.sendMessage(message, (response) => {
          const err = chrome.runtime.lastError;
          if (err) {
            const msg = String(err.message || "");
            const retryable = /Receiving end does not exist|message port closed|Could not establish connection/i.test(msg);
            done(null, retryable);
            return;
          }
          done(response ?? null, false);
        });
      } catch (_error) {
        done(null, false);
      }
    });
    const run = async (attempt) => {
      const { value, retryable } = await sendOnce();
      if (value !== null || !retryable || attempt >= maxRetries) return value;
      await new Promise((resolve) => setTimeout(resolve, 250));
      return run(attempt + 1);
    };
    return run(0);
  }
  async function clearLocalData() {
    const { storageKeys = {} } = namespace.constants || {};
    const keys = [
      storageKeys.autosaveEntries,
      "unipa.navigation.history",
      storageKeys.pageState,
      "unipa.keepalive.target",
      storageKeys.deadlineEntries,
      storageKeys.questionnaireEntries,
      storageKeys.testEntries,
      storageKeys.assignmentDetails,
      storageKeys.attendanceEntries,
      // 旧バージョン残留データの清掃用
      "unipa.timetable.entries",
      "unipa.grade.entries",
      storageKeys.courseServerCounts,
      storageKeys.materialDownload,
      storageKeys.submittedCache,
      storageKeys.questionnaireCourseMap,
      storageKeys.profileCourseState,
      storageKeys.menuMap,
      storageKeys.directNav,
      storageKeys.outageQueue,
      storageKeys.revertedTasks,
      storageKeys.updateWizard,
      storageKeys.syllabusTexts || "unipa.syllabus.texts"
    ].filter(Boolean);
    await remove(keys);
    const bag = await read(storageKeys.updateNotice);
    const record = bag?.[storageKeys.updateNotice] || {};
    const current = globalThis.chrome?.runtime?.getManifest?.()?.version || "";
    const seen = record.previousVersion || (record.version && record.version !== current ? record.version : "");
    await write({
      [storageKeys.updateNotice]: { version: seen, dismissedAt: new Date().toISOString() }
    });
    return true;
  }
  namespace.storage = {
    read,
    write,
    remove,
    stableHash,
    getSettings,
    setSettings,
    applyPreset,
    sendMessage,
    clearLocalData
  };
  globalThis.UnipaExt = namespace;
})();
