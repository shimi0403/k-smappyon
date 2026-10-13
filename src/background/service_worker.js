importScripts("../shared/constants.js", "../shared/storage.js", "../shared/utils.js", "../content/dashboard/date_utils.js");

const namespace = self.UnipaExt;
const { storageKeys, defaults, messages, unipaHostnames } = namespace.constants;
const { write, read, getSettings } = namespace.storage;
const { formatDateTime } = namespace.utils;
const KEEPALIVE_ALARM = "unipa.keepalive.safe";
const REMINDER_ALARM = "unipa.reminders.hourly";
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

async function openReleasePage(mode, previousVersion = "") {
  const query = new URLSearchParams({ mode });
  if (previousVersion) query.set("previous", previousVersion);
  const url = chrome.runtime.getURL(`src/welcome/welcome.html?${query.toString()}`);
  await chrome.tabs.create({ url, active: true }).catch(() => null);
}

chrome.runtime.onInstalled.addListener((details) => {
  const onboardingKey = storageKeys.onboardingCompleted;
  const updateNoticeKey = storageKeys.updateNotice;
  const currentVersion = chrome.runtime.getManifest().version;

  const task = (async () => {
    if (details?.reason === "install") {
      await Promise.all([namespace.storage.remove(onboardingKey), namespace.storage.remove(updateNoticeKey)]);
    } else {
      const result = await read(onboardingKey);
      if (!result[onboardingKey]) await write({ [onboardingKey]: "installed-before-1.5.0" });
      if (details?.reason === "update" && details.previousVersion !== currentVersion) {
        await write({
          [updateNoticeKey]: {
            version: currentVersion,
            previousVersion: details.previousVersion || "",
            installedAt: new Date().toISOString()
          }
        });
        await openReleasePage("update", details.previousVersion || "");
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
  if (alarm.name === REMINDER_ALARM) runReminderCheck();
});

// 資料一括DLの保存先振分け。k-smappyon/科目/授業資料名/授業資料名_ファイル名へ誘導する。
// 自サイトのDLのみ対象にする（他サイトへ影響させない）。
if (chrome.downloads?.onDeterminingFilename) {
  chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
    try {
      const url = String(item?.url || "");
      const referrer = String(item?.referrer || "");
      const own = url.startsWith("https://ksmapy.kokugakuin.ac.jp/") || referrer.startsWith("https://ksmapy.kokugakuin.ac.jp/");
      if (!own) {
        suggest();
        return;
      }
    } catch (_error) {
      suggest();
      return;
    }
    read(storageKeys.dlFolderPrefix).then((result) => {
      const record = result?.[storageKeys.dlFolderPrefix];
      const prefix = String(record?.prefix || "").replace(/^\/+|\/+$/g, "");
      if (!record?.active || !prefix || !item?.filename) {
        suggest();
        return;
      }
      const base = String(item.filename).split(/[\\/]/).pop() || item.filename;
      const filePrefix = String(record?.filePrefix || "").replace(/^\/+|\/+$/g, "");
      const name = filePrefix && !base.startsWith(`${filePrefix}_`) ? `${filePrefix}_${base}` : base;
      console.log("[k-smappyon]", "[download-route]", `${prefix}/${name}`);
      suggest({ filename: `${prefix}/${name}`, conflictAction: "uniquify" });
    }).catch(() => {
      try {
        suggest();
      } catch (_error) {}
    });
  });
}

chrome.notifications.onClicked.addListener(async (notificationId) => {
  if (!notificationId.startsWith("unipa-")) return;
  const tab = await findTargetTab();
  if (!tab?.id) return;
  await chrome.tabs.update(tab.id, { active: true }).catch(() => null);
  if (tab.windowId != null) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => null);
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


  if (message.type === messages.downloadFile) {
    handleDownloadFile(message).then(sendResponse);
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
      storageKeys.deadlineNotifications,
      storageKeys.notificationKnownItems,
      storageKeys.taskReminders,
      storageKeys.reminderNotifications,
      storageKeys.attendanceEntries,
      storageKeys.timetableEntries,
      storageKeys.gradeEntries,
      storageKeys.courseServerCounts,
      storageKeys.dlFolderPrefix,
      storageKeys.materialDownload,
      storageKeys.submittedCache,
      storageKeys.questionnaireCourseMap,
      storageKeys.outageQueue,
      storageKeys.revertedTasks,
      storageKeys.hiddenTasks,
      storageKeys.hiddenQuestionnaires,
      storageKeys.updateWizard,
      "unipa.syllabus.texts"
    ], () => sendResponse({ ok: !chrome.runtime.lastError }));
    return true;
  }

  if (message.type === messages.deadlinesUpdated) {
    handleDeadlinesUpdated(message).then(sendResponse);
    return true;
  }

  if (message.type === messages.learningItemsUpdated) {
    handleLearningItemsUpdated(message).then(sendResponse);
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
    await Promise.all([
      chrome.alarms.clear(KEEPALIVE_ALARM),
      chrome.alarms.clear(REMINDER_ALARM)
    ]);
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
  await chrome.alarms.clear(REMINDER_ALARM);
  if (settings.deadlineNotificationsEnabled || settings.newItemNotificationsEnabled) {
    await chrome.alarms.create(REMINDER_ALARM, { delayInMinutes: 1, periodInMinutes: 60 });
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

async function notify(id, title, message) {
  await chrome.notifications.create(id, { type: "basic", iconUrl: chrome.runtime.getURL("icons/active/icon-128.png"), title, message });
}

async function handleLearningItemsUpdated(message) {
  const settings = await getSettings();
  const kind = message.kind === "questionnaires" ? "questionnaires" : "assignments";
  const entries = (Array.isArray(message.entries) ? message.entries : []).filter((entry) => {
    if (kind === "questionnaires") return ["unanswered", "in_progress"].includes(entry.status);
    return Boolean(entry.id && entry.title);
  });
  const result = await read(storageKeys.notificationKnownItems);
  const known = result[storageKeys.notificationKnownItems] || {};
  const previous = new Set(Array.isArray(known[kind]) ? known[kind] : []);
  const currentIds = entries.map((entry) => entry.id).filter(Boolean);
  const firstScan = !(kind in known);
  const fresh = firstScan ? [] : entries.filter((entry) => !previous.has(entry.id));
  known[kind] = currentIds;
  await write({ [storageKeys.notificationKnownItems]: known });

  if (settings.newItemNotificationsEnabled) {
    for (const entry of fresh.slice(0, 5)) {
      const label = kind === "questionnaires" ? "新しいアンケート" : "新しい課題";
      await notify(`unipa-new-${kind}-${entry.id}`, label, [entry.title, entry.lessonName, entry.date].filter(Boolean).join("／"));
    }
  }
  return { ok: true };
}



async function runReminderCheck() {
  const settings = await getSettings();
  if (!settings.deadlineNotificationsEnabled) return { ok: true, notified: 0 };
  const result = await read([storageKeys.deadlineEntries, storageKeys.taskReminders, storageKeys.reminderNotifications]);
  const entries = namespace.utils.normalizeStoredList(result[storageKeys.deadlineEntries]);
  const reminders = result[storageKeys.taskReminders] || {};
  const notified = result[storageKeys.reminderNotifications] || {};
  const now = Date.now();
  let count = 0;

  for (const entry of entries) {
    const due = entry.dueAt ? Date.parse(entry.dueAt) : (namespace.dateUtils.extractDueDate(entry.date)?.getTime() ?? NaN);
    if (!Number.isFinite(due) || due <= now) continue;
    const custom = reminders[entry.id];
    const hours = Number(custom?.hours ?? settings.deadlineNotificationHours ?? 24);
    if (!Number.isFinite(hours) || hours <= 0) continue;
    const fingerprint = `${entry.id}:${due}:${hours}`;
    if (notified[fingerprint] || due - now > hours * 3600000) continue;
    await notify(`unipa-reminder-${entry.id}`, "K-SMAPYⅡ 課題リマインダー", `${entry.title} の締切は ${formatDateTime(new Date(due).toISOString())} です。`);
    notified[fingerprint] = new Date().toISOString();
    count += 1;
  }
  await write({ [storageKeys.reminderNotifications]: notified });
  if (settings.debugLoggingEnabled === true) console.log("[k-smappyon]", "[background] リマインダー確認", `${count}件通知`);
  return { ok: true, notified: count };
}

async function handleDeadlinesUpdated(message) {
  await handleLearningItemsUpdated({ kind: "assignments", entries: message.entries || [] });
  return runReminderCheck();
}

// 資料バイナリを受取り、指定フォルダ名で保存する。ページDOWNLOAD経由を使わない。
async function handleDownloadFile(message) {
  try {
    const sanitize = (value) => String(value || "").replace(/[<>:"/\\|?*]/g, "_").replace(/^\/+|\/+$/g, "").slice(0, 120);
    const prefix = String(message.prefix || "").split("/").map(sanitize).filter(Boolean).join("/");
    const base = String(message.filename || "資料").split(/[\\/]/).pop();
    const filePrefix = sanitize(message.filePrefix || "");
    const name = filePrefix && !base.startsWith(`${filePrefix}_`) ? `${filePrefix}_${base}` : base;
    const buffer = message.data;
    if (!buffer || !prefix || !chrome.downloads?.download) return { ok: false, reason: "bad-request" };
    const bytes = buffer instanceof ArrayBuffer ? new Uint8Array(buffer) : Uint8Array.from(buffer);
    const blob = new Blob([bytes], { type: message.mime || "application/octet-stream" });
    const url = URL.createObjectURL(blob);
    try {
      const id = await chrome.downloads.download({ url, filename: `${prefix}/${name}`, conflictAction: "uniquify", saveAs: false });
      setTimeout(() => { try { URL.revokeObjectURL(url); } catch (_error) {} }, 60000);
      return { ok: true, id };
    } finally {}
  } catch (error) {
    return { ok: false, reason: error?.message || String(error) };
  }
}
