importScripts("../shared/constants.js", "../shared/storage.js", "../shared/utils.js");

const namespace = self.UnipaExt;
const { storageKeys, defaults, messages, unipaHostnames } = namespace.constants;
const { write, read, remove, getSettings } = namespace.storage;
const KEEPALIVE_ALARM = "unipa.keepalive.safe";
const ACTION_ICONS = {
  enabled: {
    "16": "icons/active/icon-16.png",
    "32": "icons/active/icon-32.png",
    "48": "icons/active/icon-48.png",
    "128": "icons/active/icon-128.png"
  },
  disabled: {
    "16": "icons/inactive/icon-16.png",
    "32": "icons/inactive/icon-32.png",
    "48": "icons/inactive/icon-48.png",
    "128": "icons/inactive/icon-128.png"
  }
};

// 設定が変わったら、開いているタブへ伝えて早期適用のスナップショットを更新させる
// (タブが無い状態で設定を変えた場合も、次のページ表示から新しい配色になる)
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  const change = changes?.[storageKeys.settings];
  if (!change) return;
  const settings = change.newValue || {};
  chrome.tabs.query({}, (tabs) => {
    (tabs || []).forEach((tab) => {
      if (!tab?.id) return;
      chrome.tabs.sendMessage(tab.id, { type: "unipa.settings-changed", settings }).catch(() => null);
    });
  });
});

chrome.runtime.onInstalled.addListener((details) => {
  const onboardingKey = storageKeys.onboardingCompleted;
  const updateNoticeKey = storageKeys.updateNotice;
  const currentVersion = chrome.runtime.getManifest().version;
  // 更新時にクリアする走査キャッシュ。ユーザーデータ (起案・保存・既読・提出済み記録・
  // 学習した科目対応表) は残す。submittedCache は手動の提出済みマークも含むため消さない。
  const UPDATE_CACHE_KEYS = [
    storageKeys.questionnaireEntries,
    storageKeys.questionnaireCourseMap,
    storageKeys.deadlineEntries,
    storageKeys.bulletinEntries,
    storageKeys.attendanceEntries,
    storageKeys.assignmentDetails,
    storageKeys.courseServerCounts,
    storageKeys.menuMap
  ];

  const task = (async () => {
    if (details?.reason === "install") {
      await Promise.all([namespace.storage.remove(onboardingKey), namespace.storage.remove(updateNoticeKey)]);
    } else {
      const result = await read(onboardingKey);
      if (!result[onboardingKey]) await write({ [onboardingKey]: "installed-before-1.5.0" });
      if (details?.reason === "update" && details.previousVersion !== currentVersion) {
        await Promise.all(UPDATE_CACHE_KEYS.map((key) => remove(key).catch(() => null)));
        // 更新案内はイベントなしタブオープンをやめ、ページ内バナー (src/content/update_notice.js) に一本化。
        // ksmappyon.update.notice レコードは update_notice 側で管理する (SW書込はバージョンを
        // 事前承認扱いにしてしまうため書かない)。
      }
    }
    const settings = await getSettings();
    await Promise.all([syncAlarms(settings), syncActionAppearance(settings)]);
    if (settings.debugLoggingEnabled === true) console.log("[k-smappyon]", "[background] インストール/更新", details?.reason || "", details?.previousVersion || "");
  })();

  task.catch(() => null);
});

chrome.runtime.onStartup.addListener(() => {
  getSettings().then((settings) => Promise.all([syncAlarms(settings), syncActionAppearance(settings)]));
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === KEEPALIVE_ALARM) runKeepalive();
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return false;
  getSettings().then((settings) => {
    if (settings.debugLoggingEnabled === true) console.log("[k-smappyon]", "[background] 受信", message.type);
  }).catch(() => null);

  if (message.type === messages.pageSeen) {
    handlePageSeen(message, sender).then(sendResponse);
    return true;
  }

  if (message.type === messages.settingsChanged) {
    getSettings()
      .then((settings) => Promise.all([syncAlarms(settings), syncActionAppearance(settings)]))
      .then(() => sendResponse({ ok: true }));
    return true;
  }


  if (message.type === messages.clearLocalData) {
    chrome.storage.local.remove([
      storageKeys.autosaveEntries,
      storageKeys.navigationHistory,
      storageKeys.pageState,
      storageKeys.keepaliveTarget,
      storageKeys.keepaliveStatus,
      storageKeys.bulletinReadItems,
      storageKeys.bulletinEntries,
      storageKeys.deadlineEntries,
      storageKeys.questionnaireEntries,
      storageKeys.assignmentDetails,
      storageKeys.attendanceEntries,
      storageKeys.timetableEntries,
      storageKeys.gradeEntries,
      storageKeys.courseServerCounts,
      storageKeys.materialDownload,
      storageKeys.submittedCache,
      storageKeys.questionnaireCourseMap,
      storageKeys.outageQueue,
      storageKeys.revertedTasks,
      storageKeys.updateWizard,
      "unipa.syllabus.texts"
    ], () => {
      // 更新案内をもう一度出すため「見た版」を現在以外にして記録し直す
      chrome.storage.local.get(storageKeys.updateNotice).then((bag) => {
        const record = bag?.[storageKeys.updateNotice] || {};
        const current = chrome.runtime.getManifest().version;
        const seen = record.previousVersion || (record.version && record.version !== current ? record.version : "");
        return chrome.storage.local.set({
          [storageKeys.updateNotice]: { version: seen, dismissedAt: new Date().toISOString() }
        });
      }).then(() => sendResponse({ ok: !chrome.runtime.lastError }));
    });
    return true;
  }

  return false;
});

function isAllowedUrl(urlLike) {
  try {
    const url = new URL(urlLike);
    return unipaHostnames.some((hostname) => url.hostname.toLowerCase() === hostname.toLowerCase());
  } catch (_error) {
    return false;
  }
}

function isLoginUrl(urlLike) {
  const value = String(urlLike || "").toLowerCase();
  return value.includes("/pk/pky501/") || value.includes("login") || value.includes("microsoftonline");
}

async function hasSingleUnipaTab(tabId) {
  try {
    const tabs = (await chrome.tabs.query({ url: "*://ksmapy.kokugakuin.ac.jp/*" }))
      .filter((tab) => tab.id != null && isAllowedUrl(tab.url));
    return tabs.length === 1 && tabs[0].id === tabId;
  } catch (_error) {
    return false;
  }
}

async function decideAutomaticUpdateGuide(context, sender, settings) {
  const tabId = sender.tab?.id;
  if (!Number.isInteger(tabId)) return false;

  const rawMode = settings.autoQuestionnaireRefreshMode;
  const mode = ["off", "browser-start", "every-login"].includes(rawMode) ? rawMode : defaults.autoQuestionnaireRefreshMode;
  const stored = await chrome.storage.session.get(storageKeys.autoRefreshSession).catch(() => ({}));
  const state = stored[storageKeys.autoRefreshSession] || { browserTriggered: false, tabs: {} };
  if (state.mode !== mode) {
    state.mode = mode;
    state.browserTriggered = false;
    state.tabs = {};
  }
  const tabs = { ...(state.tabs || {}) };
  const previous = tabs[String(tabId)] || null;
  const route = context.route || "unknown";
  const now = Date.now();
  let shouldStart = false;

  if (route === "login") {
    tabs[String(tabId)] = { route, seenAt: now, loginSeenAt: now };
  } else {
    const isLoggedInPage = route !== "unknown" && isAllowedUrl(sender.tab?.url);
    const safeToStart = settings.extensionEnabled !== false && isLoggedInPage && await hasSingleUnipaTab(tabId);
    if (safeToStart && mode === "browser-start" && state.browserTriggered !== true) {
      shouldStart = true;
      state.browserTriggered = true;
    }
    if (safeToStart && mode === "every-login" && previous?.route === "login") {
      const lastTriggeredAt = Number(previous.lastTriggeredAt) || 0;
      shouldStart = now - lastTriggeredAt > 10000;
    }
    tabs[String(tabId)] = {
      route,
      seenAt: now,
      lastTriggeredAt: shouldStart ? now : (Number(previous?.lastTriggeredAt) || 0)
    };
  }

  // Avoid retaining entries for closed tabs forever during a long browser run.
  const cutoff = now - 24 * 60 * 60 * 1000;
  Object.keys(tabs).forEach((key) => {
    if (Number(tabs[key]?.seenAt) < cutoff) delete tabs[key];
  });
  await chrome.storage.session.set({ [storageKeys.autoRefreshSession]: { ...state, tabs, updatedAt: new Date(now).toISOString() } }).catch(() => {});
  return shouldStart;
}

async function closeStaleLoginTabs(context, sender, settings) {
  try {
    if (settings?.closeStaleLoginTabsEnabled !== true) return;
    const currentTabId = sender.tab?.id;
    const windowId = sender.tab?.windowId;
    if (!Number.isInteger(currentTabId) || !Number.isInteger(windowId)) return;
    const route = context.route || "unknown";
    if (route === "login" || route === "unknown") return;
    if (!isAllowedUrl(sender.tab?.url)) return;
    const stored = await chrome.storage.session.get(storageKeys.autoRefreshSession).catch(() => ({}));
    const tabsMap = stored[storageKeys.autoRefreshSession]?.tabs || {};
    const loginTabIds = new Set(
      Object.keys(tabsMap).filter((key) => Number(key) !== currentTabId && tabsMap[key]?.route === "login")
    );
    if (!loginTabIds.size) return;
    const openTabs = await chrome.tabs.query({ windowId, url: "*://ksmapy.kokugakuin.ac.jp/*" }).catch(() => []);
    await Promise.all(openTabs.map(async (tab) => {
      if (tab.id == null || tab.id === currentTabId) return;
      if (!loginTabIds.has(String(tab.id))) return;
      if (tab.pinned) return;
      if (!isAllowedUrl(tab.url)) return;
      await chrome.tabs.remove(tab.id).catch(() => null);
    }));
  } catch (_error) {
    // タブ整理の失敗はログイン処理に影響させない
  }
}

async function handlePageSeen(message, sender) {
  const context = message.context || {};
  const pageState = {
    ...context,
    tabId: sender.tab?.id ?? null,
    seenAt: new Date().toISOString()
  };
  const updates = { [storageKeys.pageState]: pageState };

  if (context.route === "login") {
    const stored = await read(storageKeys.keepaliveTarget);
    if (stored[storageKeys.keepaliveTarget]?.tabId === sender.tab?.id) updates[storageKeys.keepaliveTarget] = null;
  } else if (sender.tab?.id != null && isAllowedUrl(sender.tab.url)) {
    updates[storageKeys.keepaliveTarget] = {
      tabId: sender.tab.id,
      url: sender.tab.url,
      route: context.route || "unknown",
      seenAt: new Date().toISOString()
    };
  }

  await write(updates);
  const settings = await getSettings();
  const startUpdateGuide = await decideAutomaticUpdateGuide(context, sender, settings);
  await closeStaleLoginTabs(context, sender, settings);
  await syncAlarms(settings);
  return { ok: true, startUpdateGuide };
}

async function syncActionAppearance(settings) {
  const enabled = settings?.extensionEnabled !== false;
  await chrome.action.setIcon({ path: enabled ? ACTION_ICONS.enabled : ACTION_ICONS.disabled }).catch(() => null);
  await chrome.action.setTitle({ title: enabled ? "k-smappyon（ON）" : "k-smappyon（OFF）" }).catch(() => null);
}

async function syncAlarms(settings) {
  if (settings?.extensionEnabled === false) {
    await chrome.alarms.clear(KEEPALIVE_ALARM);
    return;
  }
  if (!settings.keepaliveEnabled) {
    await chrome.alarms.clear(KEEPALIVE_ALARM);
  } else {
    const interval = Math.min(30, Math.max(5, Number(settings.keepaliveIntervalMinutes) || defaults.keepaliveIntervalMinutes));
    const existing = await chrome.alarms.get(KEEPALIVE_ALARM);
    if (!existing || Math.abs(Number(existing.periodInMinutes) - interval) >= 0.001) {
      await chrome.alarms.clear(KEEPALIVE_ALARM);
      await chrome.alarms.create(KEEPALIVE_ALARM, { delayInMinutes: interval, periodInMinutes: interval });
    }
    if (settings.debugLoggingEnabled === true) console.log("[k-smappyon]", "[background] キープアライブ間隔", `${interval}分`);
  }
}

async function findTargetTab() {
  const tabs = (await chrome.tabs.query({ url: "*://ksmapy.kokugakuin.ac.jp/*" }))
    .filter((tab) => tab.id != null && isAllowedUrl(tab.url) && !isLoginUrl(tab.url));
  if (tabs.length !== 1) return null;
  return tabs[0];
}

async function writeKeepaliveStatus(result, tab) {
  const status = {
    state: result?.state || (result?.ok ? "維持" : "失敗"),
    detail: result?.detail || "応答がありませんでした。",
    ok: Boolean(result?.ok),
    method: result?.method || "",
    httpStatus: result?.status ?? null,
    route: result?.route || "unknown",
    tabId: tab?.id ?? null,
    checkedAt: new Date().toISOString()
  };
  await write({ [storageKeys.keepaliveStatus]: status });
  return status;
}

async function runKeepalive() {
  const settings = await getSettings();
  if (!settings.keepaliveEnabled) {
    const status = await writeKeepaliveStatus({ ok: true, state: "無効", detail: "セッション維持は無効です。" }, null);
    return { ok: true, status };
  }

  const openUnipaTabs = (await chrome.tabs.query({ url: "*://ksmapy.kokugakuin.ac.jp/*" }))
    .filter((candidate) => candidate.id != null && isAllowedUrl(candidate.url) && !isLoginUrl(candidate.url));
  if (openUnipaTabs.length > 1) {
    const status = await writeKeepaliveStatus({
      ok: true,
      state: "待機",
      detail: "K-SMAPYⅡが複数タブで開かれているため、別画面エラーを避けて通信しませんでした。",
      method: "公式通知確認"
    }, null);
    return { ok: true, status };
  }

  const tab = await findTargetTab();
  if (!tab) {
    const status = await writeKeepaliveStatus({ ok: false, state: "未実行", detail: "ログイン済みのK-SMAPYⅡタブが見つからないため通信しませんでした。" }, null);
    return { ok: false, status };
  }

  // 自動更新・資料DLの実行中は並行通信を避ける (ViewState競合による操作無効防止)
  try {
    const flow = await read([storageKeys.updateWizard, storageKeys.materialDownload]);
    const fresh = (state) => state?.active && Number.isFinite(Date.parse(state.updatedAt || "")) &&
      Date.now() - Date.parse(state.updatedAt || "") < 15 * 60 * 1000;
    if (fresh(flow[storageKeys.updateWizard]) || fresh(flow[storageKeys.materialDownload])) {
      const status = await writeKeepaliveStatus({
        ok: true,
        state: "待機",
        detail: "自動更新または資料DLの実行中のため、別画面エラーを避けて通信しませんでした。",
        method: "公式通知確認"
      }, null);
      return { ok: true, status };
    }
  } catch (_error) {}

  try {
    const result = await chrome.tabs.sendMessage(tab.id, { type: messages.keepalivePing });
    const status = await writeKeepaliveStatus(result, tab);
    if (settings.debugLoggingEnabled === true) console.log("[k-smappyon]", "[background] セッション維持", status.state, status.detail);
    return { ok: Boolean(result?.ok), status };
  } catch (error) {
    const status = await writeKeepaliveStatus({
      ok: false,
      state: "未実行",
      detail: error?.message?.includes("Receiving end") ? "対象タブを再読み込みするとセッション維持が有効になります。" : (error?.message || String(error))
    }, tab);
    return { ok: false, status };
  }
}
