importScripts("../shared/constants.js", "../shared/storage.js", "../shared/utils.js", "../shared/license_gate.js", "../shared/license.js");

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

chrome.runtime.onInstalled.addListener((details) => {
  const updateNoticeKey = storageKeys.updateNotice;
  const currentVersion = chrome.runtime.getManifest().version;
  // 更新時にクリアする走査キャッシュ。ユーザーデータ (起案・保存・既読・提出済み記録・
  // 学習した科目対応表) は残す。submittedCache は手動の提出済みマークも含むため消さない。
  const UPDATE_CACHE_KEYS = [
    storageKeys.questionnaireEntries,
    storageKeys.testEntries,
    storageKeys.lessonBulletinEntries,
    storageKeys.enrolledCourses,
    storageKeys.deadlineEntries,
    storageKeys.attendanceEntries,
    storageKeys.assignmentDetails,
    storageKeys.courseServerCounts,
    storageKeys.menuMap,
    storageKeys.updateWizard,
    storageKeys.directNav,
    storageKeys.materialDownload
  ];

  const task = (async () => {
    await ensureLegacyAutoLicense({ installDetails: details }).catch(() => null);
    if (details?.reason === "install") {
      await remove([updateNoticeKey]);
      await write({
        [storageKeys.installSpotlight]: {
          pending: true,
          installedAt: new Date().toISOString()
        }
      });
      await chrome.tabs?.create?.({
        url: chrome.runtime.getURL("src/welcome/welcome.html?mode=install")
      }).catch?.(() => null);
    } else if (details?.reason === "update") {
      if (details.previousVersion !== currentVersion) {
        await remove(UPDATE_CACHE_KEYS).catch(() => null);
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
  ensureLegacyAutoLicense().catch(() => null);
  getSettings()
    .then((settings) => Promise.all([syncAlarms(settings), syncActionAppearance(settings)]))
    .catch(() => null);
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === KEEPALIVE_ALARM) runKeepalive().catch(() => null);
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return false;

  if (message.type === messages.pageSeen) {
    handlePageSeen(message, sender).then(sendResponse).catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (message.type === messages.settingsChanged) {
    getSettings()
      .then((settings) => Promise.all([syncAlarms(settings), syncActionAppearance(settings)]))
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (message.type === messages.clearLocalData) {
    namespace.storage.clearLocalData()
      .then((ok) => sendResponse({ ok }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (message.type === messages.materialDlExpect) {
    pushMaterialDlExpect(message).then(() => sendResponse({ ok: true })).catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (message.type === messages.materialDlClear) {
    clearMaterialDlExpect().then(() => sendResponse({ ok: true })).catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (message.type === messages.licenseStatus) {
    handleLicenseStatus().then(sendResponse).catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (message.type === messages.licenseVerify) {
    handleLicenseVerify(message.key).then(sendResponse).catch(() => sendResponse({ ok: false, message: "認証処理でエラーが発生しました。" }));
    return true;
  }

  if (message.type === messages.licenseDeactivate) {
    handleLicenseDeactivate().then(sendResponse).catch(() => sendResponse({ ok: false }));
    return true;
  }

  return false;
});

const MATERIAL_DL_EXPECT_KEY = "unipa.material.dl.expect";
const MATERIAL_DL_TTL_MS = 90 * 1000;
const WINDOWS_RESERVED_NAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
let dlExpectQueue = [];
let dlQueueChain = Promise.resolve();

function sanitizeFilePart(raw, fallback = "material", maxLen = 100) {
  const limit = Math.max(1, Number(maxLen) || 100);
  const cleaned = String(raw || "")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .replace(/[\s\u3000]+/g, " ")
    .replace(/[. ]+$/g, "")
    .trim();
  let base = (cleaned || fallback).slice(0, limit).replace(/[. ]+$/g, "").trim();
  if (!base) base = String(fallback || "material").slice(0, limit);
  return WINDOWS_RESERVED_NAME.test(base) ? `_${base}`.slice(0, limit) : base;
}

function splitFileExtension(filename) {
  const base = String(filename || "").split(/[\\/]/).pop() || "";
  const dotIdx = base.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === base.length - 1) return { stem: base, base, ext: "" };
  const ext = base.slice(dotIdx);
  return /^[.][A-Za-z0-9]{1,10}$/.test(ext)
    ? { stem: base.slice(0, dotIdx), base, ext }
    : { stem: base, base, ext: "" };
}

function pruneExpectQueue(list) {
  const now = Date.now();
  return (Array.isArray(list) ? list : []).filter((entry) =>
    entry && entry.materialTitle && (now - Number(entry.createdAt || 0) < MATERIAL_DL_TTL_MS) && Number(entry.remainingFiles || 0) > 0
  );
}

async function loadDlExpectQueue() {
  dlExpectQueue = pruneExpectQueue(dlExpectQueue);
  if (dlExpectQueue.length) return dlExpectQueue;
  try {
    const stored = await chrome.storage.session.get(MATERIAL_DL_EXPECT_KEY);
    dlExpectQueue = pruneExpectQueue(stored?.[MATERIAL_DL_EXPECT_KEY]);
  } catch (_error) {}
  return dlExpectQueue;
}

async function saveDlExpectQueue(nextQueue) {
  dlExpectQueue = pruneExpectQueue(nextQueue);
  try {
    await chrome.storage.session.set({ [MATERIAL_DL_EXPECT_KEY]: dlExpectQueue });
  } catch (_error) {}
}

function pushMaterialDlExpect(message) {
  const materialTitle = String(message?.materialTitle || "").trim();
  if (!materialTitle) return Promise.resolve();
  const totalFiles = Math.max(1, Number(message?.totalFiles) || 1);
  // 1資料ずつ直列処理するため、一部ブロック等で残骸が残っても次資料へ混入させない
  const next = [{
    materialTitle,
    totalFiles,
    remainingFiles: totalFiles,
    createdAt: Date.now()
  }];
  dlQueueChain = dlQueueChain.catch(() => null).then(() => saveDlExpectQueue(next));
  return dlQueueChain;
}

function clearMaterialDlExpect() {
  dlQueueChain = dlQueueChain.catch(() => null).then(async () => {
    dlExpectQueue = [];
    try {
      await chrome.storage.session.remove(MATERIAL_DL_EXPECT_KEY);
    } catch (_error) {}
  });
  return dlQueueChain;
}

function isUnipaDownloadItem(item) {
  const urls = [item?.finalUrl, item?.url, item?.referrer].filter(Boolean);
  return urls.some((u) => isAllowedUrl(u));
}

function buildSuggestedMaterialPath(entry, origFilename) {
  const { stem, ext } = splitFileExtension(origFilename);
  const safeTitle = sanitizeFilePart(entry.materialTitle, "授業資料");
  const safeStem = sanitizeFilePart(stem || "material", "material", Math.max(1, 100 - ext.length));
  const safeOrig = `${safeStem}${ext}`;
  if (Number(entry.totalFiles) === 1 && ext) {
    const singleStem = sanitizeFilePart(entry.materialTitle, "授業資料", Math.max(1, 100 - ext.length));
    return `${singleStem}${ext}`;
  }
  return `${safeTitle}/${safeOrig}`;
}

chrome.downloads?.onDeterminingFilename?.addListener((downloadItem, suggest) => {
  if (!isUnipaDownloadItem(downloadItem)) return false;

  const consumeFrom = (queue) => {
    const list = pruneExpectQueue(queue);
    if (!list.length) return { filename: "", next: list };
    const head = list[0];
    const filename = buildSuggestedMaterialPath(head, downloadItem?.filename || "");
    head.remainingFiles = Math.max(0, Number(head.remainingFiles || 1) - 1);
    const next = pruneExpectQueue(list);
    return { filename, next };
  };

  let finished = false;
  const done = (suggestion) => {
    if (finished) return;
    finished = true;
    try {
      if (suggestion) suggest(suggestion);
      else suggest();
    } catch (_error) {}
  };
  const guardTimer = setTimeout(() => done(null), 1200);
  dlQueueChain = dlQueueChain
    .catch(() => null)
    .then(() => loadDlExpectQueue())
    .then(async (queue) => {
      if (finished) return;
      const { filename, next } = consumeFrom(queue);
      await saveDlExpectQueue(next);
      clearTimeout(guardTimer);
      done(filename ? { filename, conflictAction: "uniquify" } : null);
    })
    .catch(() => {
      clearTimeout(guardTimer);
      done(null);
    });
  return true;
});

function isAllowedUrl(urlLike) {
  try {
    const url = new URL(urlLike);
    return unipaHostnames.some((hostname) => url.hostname.toLowerCase() === hostname.toLowerCase());
  } catch (_error) {
    return false;
  }
}

function isLoginEntryUrl(urlLike) {
  try {
    const url = new URL(urlLike);
    if (!isAllowedUrl(urlLike)) return false;
    if (url.searchParams.has("guestlogin")) return false;
    const pathname = url.pathname.toLowerCase();
    if (pathname === "/" || pathname === "/uprx" || pathname === "/uprx/") return true;
    if (/^\/uprx\/up\/pk\/pky(?:001|501)\/?$/.test(pathname)) return true;
    if (/^\/uprx\/up\/pk\/pky(?:001|501)\/pky(?:00101|50101)\.xhtml$/.test(pathname)) return true;
    if (/^\/uprx\/(?:mobile)?shibbolethauthservlet$/.test(pathname)) return true;
    return false;
  } catch (_error) {
    return false;
  }
}

function isKnownLoggedInUrl(urlLike) {
  try {
    const url = new URL(urlLike);
    if (!isAllowedUrl(urlLike) || isLoginEntryUrl(urlLike)) return false;
    const pathname = url.pathname.toLowerCase();
    return /^\/uprx\/up\/(?:pk\/pky(?:001|501)\/pky(?:00102|50102)\.xhtml|(?:bs|jg|xu|km|ss|sp)\/)/.test(pathname);
  } catch (_error) {
    return false;
  }
}

function isLoginUrl(urlLike) {
  if (isLoginEntryUrl(urlLike)) return true;
  const value = String(urlLike || "").toLowerCase();
  return value.includes("microsoftonline") || value.includes("/login");
}

async function hasSingleUnipaTab(tabId) {
  try {
    const tabs = (await chrome.tabs.query({ url: "*://ksmapy.kokugakuin.ac.jp/*" }))
      .filter((tab) => tab.id != null && isAllowedUrl(tab.url) && !isLoginEntryUrl(tab.url));
    return tabs.length === 1 && tabs[0].id === tabId;
  } catch (_error) {
    return false;
  }
}

let autoRefreshSessionChain = Promise.resolve();

function decideAutomaticUpdateGuide(context, sender, settings) {
  const run = async () => {
    const tabId = sender.tab?.id;
    if (!Number.isInteger(tabId)) return false;

    const rawMode = settings.autoQuestionnaireRefreshMode;
    const mode = ["off", "browser-start", "every-login"].includes(rawMode) ? rawMode : defaults.autoQuestionnaireRefreshMode;
    const stored = await chrome.storage.session.get(storageKeys.autoRefreshSession).catch(() => ({}));
    const state = stored[storageKeys.autoRefreshSession] || { browserTriggered: false, tabs: {} };
    if (state.mode !== mode) {
      state.mode = mode;
      state.browserTriggered = false;
    }
    const tabs = { ...(state.tabs || {}) };
    const previous = tabs[String(tabId)] || null;
    const route = context.route || "unknown";
    const now = Date.now();
    let shouldStart = false;

    if (route === "login") {
      tabs[String(tabId)] = {
        route,
        seenAt: now,
        loginSeenAt: now,
        lastTriggeredAt: Number(previous?.lastTriggeredAt) || 0
      };
    } else {
      const noticeBag = await read([storageKeys.updateNotice]).catch(() => ({}));
      const noticeRec = noticeBag?.[storageKeys.updateNotice] || null;
      const currentVer = chrome.runtime.getManifest?.().version || "";
      const updateNoticePending = Boolean(
        noticeRec && (noticeRec.version || noticeRec.dismissedAt) && currentVer && noticeRec.version !== currentVer
      );
      const isLoggedInPage = route !== "unknown" && isAllowedUrl(sender.tab?.url);
      const safeToStart = settings.extensionEnabled !== false && !updateNoticePending && isLoggedInPage && await hasSingleUnipaTab(tabId);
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
  };
  const next = autoRefreshSessionChain.catch(() => null).then(run);
  autoRefreshSessionChain = next;
  return next;
}

async function closeStaleLoginTabs(context, sender, settings) {
  try {
    if (settings?.extensionEnabled === false || settings?.closeStaleLoginTabsEnabled !== true) return;
    const currentTabId = sender.tab?.id;
    const windowId = sender.tab?.windowId;
    if (!Number.isInteger(currentTabId)) return;
    const route = context.route || "unknown";
    if (route === "login") return;
    if (route === "unknown" && context.loggedIn !== true) return;
    if (!isAllowedUrl(sender.tab?.url) || isLoginEntryUrl(sender.tab?.url)) return;
    try {
      if (new URL(sender.tab.url).searchParams.has("guestlogin")) return;
    } catch (_error) {
      return;
    }
    const stored = await chrome.storage.session.get(storageKeys.autoRefreshSession).catch(() => ({}));
    const tabsMap = stored[storageKeys.autoRefreshSession]?.tabs || {};
    const loginTabIds = new Set(
      Object.keys(tabsMap).filter((key) => Number(key) !== currentTabId && tabsMap[key]?.route === "login")
    );
    const query = Number.isInteger(windowId)
      ? { windowId, url: "*://ksmapy.kokugakuin.ac.jp/*" }
      : { url: "*://ksmapy.kokugakuin.ac.jp/*" };
    const openTabs = await chrome.tabs.query(query).catch(() => []);
    await Promise.all(openTabs.map(async (tab) => {
      if (tab.id == null || tab.id === currentTabId || tab.pinned || tab.active) return;
      if (!isAllowedUrl(tab.url)) return;
      const isStaleLogin = isLoginEntryUrl(tab.url) || (loginTabIds.has(String(tab.id)) && !isKnownLoggedInUrl(tab.url));
      if (!isStaleLogin) return;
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
  await write({ [storageKeys.pageState]: pageState });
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

const KEEPALIVE_INTERVAL_MINUTES = 4;

async function syncAlarms(settings) {
  if (settings?.extensionEnabled === false) {
    await chrome.alarms.clear(KEEPALIVE_ALARM);
    return;
  }
  const existing = await chrome.alarms.get(KEEPALIVE_ALARM);
  if (!existing || Math.abs(Number(existing.periodInMinutes) - KEEPALIVE_INTERVAL_MINUTES) >= 0.001) {
    await chrome.alarms.clear(KEEPALIVE_ALARM);
    await chrome.alarms.create(KEEPALIVE_ALARM, { delayInMinutes: KEEPALIVE_INTERVAL_MINUTES, periodInMinutes: KEEPALIVE_INTERVAL_MINUTES });
  }
}

function keepaliveCandidates(tabs) {
  return (Array.isArray(tabs) ? tabs : []).filter((candidate) => (
    candidate
    && candidate.id != null
    && isAllowedUrl(candidate.url)
    && !isLoginUrl(candidate.url)
    && (!candidate.status || candidate.status === "complete")
    && !candidate.discarded
  ));
}

function selectKeepaliveTab(tabs) {
  const candidates = keepaliveCandidates(tabs);
  if (!candidates.length) return null;
  candidates.sort((a, b) => (
    (Number(Boolean(b.active)) - Number(Boolean(a.active)))
    || (Number(b.lastAccessed || 0) - Number(a.lastAccessed || 0))
    || (Number(b.id || 0) - Number(a.id || 0))
  ));
  return candidates[0];
}

async function runKeepalive() {
  const settings = await getSettings();
  if (settings.extensionEnabled === false) return { ok: true };

  const allUnipaTabs = await chrome.tabs.query({ url: "*://ksmapy.kokugakuin.ac.jp/*" }).catch(() => []);
  // 単一タブ原則: ポータルを複数タブで開いている間は通信しない (ViewState競合防止)
  if (keepaliveCandidates(allUnipaTabs).length !== 1) return { ok: true, deferred: true };
  const tab = selectKeepaliveTab(allUnipaTabs);
  if (!tab) return { ok: true };

  // 自動更新・資料DLの実行中は並行通信を避ける (ViewState競合による操作無効防止)
  try {
    const flow = await read([storageKeys.updateWizard, storageKeys.materialDownload]);
    const fresh = (state) => state?.active && Number.isFinite(Date.parse(state.updatedAt || "")) &&
      Date.now() - Date.parse(state.updatedAt || "") < 15 * 60 * 1000;
    if (fresh(flow[storageKeys.updateWizard]) || fresh(flow[storageKeys.materialDownload])) return { ok: true };
  } catch (_error) {}

  try {
    const result = await chrome.tabs.sendMessage(tab.id, { type: messages.keepalivePing });
    return { ok: Boolean(result?.ok) };
  } catch (_error) {
    return { ok: false };
  }
}

const LICENSE_REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000;
let licenseRefreshInFlight = "";
let legacyAutoCheckChain = Promise.resolve();

function ensureLegacyAutoLicense({ installDetails = null } = {}) {
  const run = async () => {
    const license = namespace.license;
    if (!license?.isLicensingEnabled?.()) {
      return { active: true, record: null, checked: false };
    }
    const licenseKey = storageKeys.licenseState || "ksmappyon.license.state";
    const installMetaKey = storageKeys.installMeta || "ksmappyon.install.meta";
    const headBag = await read([licenseKey, installMetaKey]).catch(() => ({}));
    const currentRecord = headBag?.[licenseKey] || null;
    const headMeta = headBag?.[installMetaKey];

    if (license.isProActive?.(currentRecord)) {
      return { active: true, record: currentRecord, granted: false, reason: "already-active" };
    }
    if (headMeta && typeof headMeta === "object" && headMeta.legacyEligible === false) {
      return { active: false, record: currentRecord, granted: false, reason: "recorded-new-install" };
    }

    const probeKeys = Array.from(new Set([
      licenseKey,
      installMetaKey,
      ...(Array.isArray(license.LEGACY_STORAGE_KEYS) ? license.LEGACY_STORAGE_KEYS : [])
    ]));
    const bag = await read(probeKeys).catch(() => ({}));
    const currentVersion = String(chrome.runtime?.getManifest?.()?.version || "");
    const nowIso = new Date().toISOString();

    const detection = license.detectLegacyExistingUser(bag, { installDetails });
    if (detection.eligible) {
      const granted = license.createLegacyAutoLicenseRecord({ reason: detection.reason });
      const existingMeta = bag?.[installMetaKey];
      const nextMeta = existingMeta && typeof existingMeta === "object"
        ? { ...existingMeta, legacyEligible: true, reason: existingMeta.reason || detection.reason, evaluatedAt: nowIso }
        : {
            firstInstalledAt: detection.earliestTimestamp ? new Date(detection.earliestTimestamp).toISOString() : nowIso,
            firstInstalledVersion: String(installDetails?.previousVersion || currentVersion),
            legacyEligible: true,
            reason: detection.reason,
            evaluatedAt: nowIso
          };
      await write({
        [licenseKey]: granted,
        [installMetaKey]: nextMeta
      });
      return { active: true, record: granted, granted: true, reason: detection.reason };
    }

    if (!bag?.[installMetaKey]) {
      await write({
        [installMetaKey]: {
          firstInstalledAt: nowIso,
          firstInstalledVersion: currentVersion,
          legacyEligible: false,
          reason: detection.reason,
          evaluatedAt: nowIso
        }
      });
    }
    return { active: false, record: bag?.[licenseKey] || currentRecord, granted: false, reason: detection.reason };
  };

  const next = legacyAutoCheckChain.catch(() => null).then(run);
  legacyAutoCheckChain = next;
  return next;
}

async function getOrCreateLicenseDeviceId() {
  const key = storageKeys.licenseDeviceId || "ksmappyon.license.device-id";
  const bag = await read(key).catch(() => ({}));
  const existing = String(bag?.[key] || "").trim();
  if (existing) return existing.slice(0, 64);
  const rawId = typeof crypto?.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const created = `ksmappyon-${rawId}`.slice(0, 64);
  await write({ [key]: created }).catch(() => null);
  return created;
}

async function refreshLicenseInBackground(record, keyName) {
  const license = namespace.license;
  if (!license?.isLicensingEnabled?.() || !record?.key || record.status !== "active") return;
  const verifiedAt = Date.parse(record.verifiedAt || "");
  if (Number.isFinite(verifiedAt) && Date.now() - verifiedAt < LICENSE_REFRESH_INTERVAL_MS) return;
  if (licenseRefreshInFlight === record.key) return;
  licenseRefreshInFlight = record.key;
  try {
    const instanceName = await getOrCreateLicenseDeviceId();
    const res = await license.verifyLicenseRemote(record.key, {
      instanceId: record.instanceId,
      instanceName
    });
    if (res?.ok && res.record) {
      await write({ [keyName]: res.record });
    }
  } catch (_error) {
    /* オフライン・一時障害時は猶予期間キャッシュを維持 */
  } finally {
    if (licenseRefreshInFlight === record.key) licenseRefreshInFlight = "";
  }
}

async function handleLicenseStatus() {
  const license = namespace.license;
  if (!license?.isLicensingEnabled?.()) {
    return {
      ok: true,
      active: true,
      licensingEnabled: false,
      provider: license?.DEFAULT_CONFIG?.provider || "none",
      purchaseUrl: "",
      record: license?.sanitizePublicRecord?.(null) || { status: "inactive" }
    };
  }
  await ensureLegacyAutoLicense().catch(() => null);
  const key = storageKeys.licenseState || "ksmappyon.license.state";
  const bag = await read(key);
  const record = bag?.[key] || null;
  const active = Boolean(license?.isProActive?.(record));
  if (active && record?.key) {
    refreshLicenseInBackground(record, key).catch(() => null);
  }
  return {
    ok: true,
    active,
    licensingEnabled: true,
    provider: license?.DEFAULT_CONFIG?.provider || "unconfigured",
    purchaseUrl: license?.DEFAULT_CONFIG?.purchaseUrl || "",
    record: license?.sanitizePublicRecord?.(record) || { status: "inactive" }
  };
}

async function handleLicenseVerify(rawKey) {
  const license = namespace.license;
  if (!license) return { ok: false, message: "ライセンスモジュールが読み込まれていません。" };
  if (!license.isLicensingEnabled?.()) {
    return {
      ok: true,
      active: true,
      licensingEnabled: false,
      record: license.sanitizePublicRecord(null),
      message: "このビルドではライセンス認証は不要です（全機能が利用可能です）。"
    };
  }
  const keyName = storageKeys.licenseState || "ksmappyon.license.state";
  const instanceName = await getOrCreateLicenseDeviceId();
  const result = await license.verifyLicenseRemote(rawKey, { instanceName });
  if (result.ok && result.record) {
    await write({ [keyName]: result.record });
    return {
      ok: true,
      active: true,
      licensingEnabled: true,
      record: license.sanitizePublicRecord(result.record),
      message: "ライセンスを認証しました。"
    };
  }
  return {
    ok: false,
    unconfigured: Boolean(result.unconfigured),
    message: result.message || "ライセンス認証に失敗しました。"
  };
}

async function handleLicenseDeactivate() {
  const license = namespace.license;
  if (!license?.isLicensingEnabled?.()) {
    return {
      ok: true,
      active: true,
      licensingEnabled: false,
      record: license?.sanitizePublicRecord?.(null)
    };
  }
  const keyName = storageKeys.licenseState || "ksmappyon.license.state";
  const bag = await read(keyName);
  const record = bag?.[keyName] || null;
  await license?.deactivateLicenseRemote?.(record);
  await remove(keyName);
  return { ok: true, active: false, licensingEnabled: true, record: license?.sanitizePublicRecord?.(null) };
}

namespace.serviceWorkerHelpers = {
  isLoginEntryUrl,
  isKnownLoggedInUrl,
  isLoginUrl,
  closeStaleLoginTabs,
  selectKeepaliveTab,
  decideAutomaticUpdateGuide,
  handlePageSeen,
  ensureLegacyAutoLicense,
  getOrCreateLicenseDeviceId,
  handleLicenseStatus,
  handleLicenseVerify,
  handleLicenseDeactivate
};
