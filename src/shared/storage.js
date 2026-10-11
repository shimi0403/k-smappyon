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
    // 1.9で自動ログインを既定ONに統一。更新時のみ1回だけ既存OFFをONへ移行する。
    const AUTO_LOGIN_MIGRATION_FLAG = "autoLoginDefaultMigrated20261002";
    return read(storageKeys.settings).then(async (result) => {
      const stored = { ...(result[storageKeys.settings] || {}) };
      let autoLoginMigrated = false;
      if (stored.autoLoginClickEnabled === false && stored[AUTO_LOGIN_MIGRATION_FLAG] !== true) {
        stored.autoLoginClickEnabled = true;
        stored[AUTO_LOGIN_MIGRATION_FLAG] = true;
        autoLoginMigrated = true;
      }
      const settings = { ...defaults, ...stored };
      if (autoLoginMigrated) await write({ [storageKeys.settings]: settings });
      return settings;
    });
  }
  function setSettings(settings) {
    const { storageKeys } = namespace.constants;
    return getSettings()
      .then((current) => ({ ...current, ...settings }))
      .then((next) => write({ [storageKeys.settings]: next }).then(() => next));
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
