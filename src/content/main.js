;(function () {
  const namespace = globalThis.UnipaExt || {};
  namespace.build = namespace.utils?.getManifestVersion?.() || "";
  const { messages, storageKeys } = namespace.constants;
  const { getSettings, sendMessage } = namespace.storage;
  const { isLikelyUnipaPage } = namespace.selectors;
  const LICENSE_KEY = storageKeys?.licenseState || "ksmappyon.license.state";
  const PREVIEW_BAR_ID = "unipa-pro-preview-bar";
  let started = false;
  let initialized = false;
  let currentSettings = null;
  let currentLicenseRecord = null;
  let pendingSettings = null;

  const proPreviewState = {
    customTheme: false,
    customBg: false,
    dashboard: false,
    expiresAt: 0,
    timer: null,
    tickTimer: null
  };

  async function readLicenseRecord() {
    try {
      const bag = await chrome.storage?.local?.get?.(LICENSE_KEY);
      return bag?.[LICENSE_KEY] || null;
    } catch (_error) {
      return null;
    }
  }

  function getProAccess() {
    if (namespace.license?.getFeatureAccess) {
      return namespace.license.getFeatureAccess(currentLicenseRecord);
    }
    return { proActive: true, customTheme: true, customBg: true, dashboard: true };
  }

  function isProPreviewActive() {
    return Boolean(
      (proPreviewState.customTheme || proPreviewState.customBg || proPreviewState.dashboard)
      && proPreviewState.expiresAt > Date.now()
    );
  }

  function getProPreviewState() {
    const active = isProPreviewActive();
    return {
      active,
      customTheme: active && proPreviewState.customTheme,
      customBg: active && proPreviewState.customBg,
      dashboard: active && proPreviewState.dashboard,
      expiresAt: active ? proPreviewState.expiresAt : 0,
      remainingSec: active ? Math.max(1, Math.ceil((proPreviewState.expiresAt - Date.now()) / 1000)) : 0
    };
  }

  function resolveEffective(raw, { includePreview = true } = {}) {
    const base = raw || {};
    if (!namespace.license?.applyFeatureGate) {
      return {
        settings: { ...base },
        access: { proActive: true, customTheme: true, customBg: true, dashboard: true },
        previewing: { customTheme: false, customBg: false, dashboard: false }
      };
    }
    const previewFlags = includePreview && isProPreviewActive() ? proPreviewState : {};
    return namespace.license.applyFeatureGate(base, currentLicenseRecord, previewFlags);
  }

  function removeProPreviewBar() {
    document.getElementById(PREVIEW_BAR_ID)?.remove();
  }

  function renderProPreviewBar() {
    if (!isProPreviewActive() || !document.body) {
      removeProPreviewBar();
      return;
    }
    const labels = [];
    if (proPreviewState.customTheme) labels.push("カスタムカラー");
    if (proPreviewState.customBg) labels.push("背景画像");
    if (proPreviewState.dashboard) labels.push("学習ダッシュボード");
    const sec = Math.max(1, Math.ceil((proPreviewState.expiresAt - Date.now()) / 1000));
    let bar = document.getElementById(PREVIEW_BAR_ID);
    if (!bar) {
      bar = document.createElement("div");
      bar.id = PREVIEW_BAR_ID;
      bar.className = "unipa-pro-preview-bar";
      bar.dataset.unipaExtension = "pro-preview-bar";
      bar.setAttribute("role", "status");
      bar.setAttribute("aria-live", "polite");
      const badge = document.createElement("span");
      badge.className = "unipa-pro-badge";
      badge.textContent = "Pro プレビュー";
      const text = document.createElement("span");
      text.className = "unipa-pro-preview-bar__text";
      const stopBtn = document.createElement("button");
      stopBtn.type = "button";
      stopBtn.className = "unipa-pro-preview-bar__stop";
      stopBtn.textContent = "プレビュー終了";
      stopBtn.addEventListener("click", () => stopProPreview());
      bar.append(badge, text, stopBtn);
      document.body.append(bar);
    }
    const textEl = bar.querySelector(".unipa-pro-preview-bar__text");
    if (textEl) {
      textEl.textContent = `${labels.join("・")} を一時プレビュー中（残り ${sec} 秒／リロードで終了）`;
    }
  }

  function clearProPreviewTimers() {
    clearTimeout(proPreviewState.timer);
    clearInterval(proPreviewState.tickTimer);
    proPreviewState.timer = null;
    proPreviewState.tickTimer = null;
  }

  function stopProPreview({ rerender = true } = {}) {
    const wasActive = Boolean(proPreviewState.customTheme || proPreviewState.customBg || proPreviewState.dashboard || document.getElementById(PREVIEW_BAR_ID));
    clearProPreviewTimers();
    proPreviewState.customTheme = false;
    proPreviewState.customBg = false;
    proPreviewState.dashboard = false;
    proPreviewState.expiresAt = 0;
    removeProPreviewBar();
    if (wasActive) {
      chrome.runtime?.sendMessage?.({ type: messages.proPreviewStopped || "UNIPA_PRO_PREVIEW_STOPPED" })?.catch?.(() => {});
    }
    if (rerender && wasActive && initialized && currentSettings) {
      applySettings(currentSettings).catch(() => {});
    }
  }

  function startProPreview(features, { durationMs } = {}) {
    const list = (Array.isArray(features) ? features : [features]).filter(Boolean);
    const access = getProAccess();
    const targets = list.filter((name) => (
      (name === "customTheme" && !access.customTheme)
      || (name === "customBg" && !access.customBg)
      || (name === "dashboard" && !access.dashboard)
    ));
    if (!targets.length) {
      return { ok: true, active: isProPreviewActive(), proActive: access.proActive };
    }
    const defaultDuration = namespace.license?.PRO_PREVIEW_DURATION_MS || 30000;
    const clampedMs = Math.min(120000, Math.max(1000, Number(durationMs) || defaultDuration));
    const wasActive = isProPreviewActive();
    targets.forEach((name) => {
      proPreviewState[name] = true;
    });
    // プレビュー中の再トリガーで期限を延長しない (操作を続ければ無限に使えるのを防ぐ)
    if (!wasActive) {
      proPreviewState.expiresAt = Date.now() + clampedMs;
    }
    const remainingMs = Math.max(1, proPreviewState.expiresAt - Date.now());
    clearProPreviewTimers();
    renderProPreviewBar();
    proPreviewState.tickTimer = setInterval(() => {
      if (!isProPreviewActive()) {
        stopProPreview();
        return;
      }
      renderProPreviewBar();
    }, 1000);
    proPreviewState.timer = setTimeout(() => {
      stopProPreview();
    }, remainingMs);
    if (currentSettings && currentSettings.extensionEnabled !== false) {
      const effective = resolveEffective(currentSettings, { includePreview: true }).settings;
      applyTheme(effective);
      namespace.earlyUx?.updateSettings?.(effective, { persistSnapshot: false });
      if (proPreviewState.dashboard) {
        namespace.deadlineDashboard?.rescan?.();
      }
    }
    return { ok: true, active: true, proActive: false, state: getProPreviewState() };
  }

  namespace.proPreview = {
    start: startProPreview,
    stop: stopProPreview,
    isActive: isProPreviewActive,
    getState: getProPreviewState,
    getAccess: getProAccess
  };


  function applyUiMode(settings) {
    const enabled = settings?.extensionEnabled !== false;
    const html = document.documentElement;
    html.classList.toggle("unipa-ext-active", enabled);
    html.dataset.unipaExtensionEnabled = enabled ? "true" : "false";
    if (enabled && settings?.classProfileAutoExpandEnabled !== false) html.dataset.unipaCpAutoExpand = "true";
    else delete html.dataset.unipaCpAutoExpand;
    if (enabled && settings?.classProfileRefineEnabled !== false) html.dataset.unipaCpRefine = "true";
    else delete html.dataset.unipaCpRefine;
    if (enabled && settings?.allowTestCopyPasteEnabled !== false) html.dataset.unipaAllowTestCopy = "true";
    else delete html.dataset.unipaAllowTestCopy;
  }

  // 配色テーマ・等幅フォントの適用。themeMode (light/dark/system) で決める。
  // Dark Reader 等が有効なときは CSS 側で自前ダークを効かせない (DR優先)。
  function applyTheme(settings) {
    const prefersDark = Boolean(window.matchMedia?.("(prefers-color-scheme: dark)")?.matches);
    namespace.themeUtils?.applyThemeAttributes?.(document.documentElement, settings, prefersDark);
    const route = namespace.pageContext?.detectPageType?.() || document.documentElement.dataset.unipaPage || "";
    namespace.themeUtils?.applyLessonBoxAttributes?.(document.documentElement, settings, {
      active: settings?.extensionEnabled !== false && route === "portal"
    });
    namespace.earlyUx?.syncCustomBackground?.(settings);
  }

  // system 追従: OSの配色設定が変わったら切り替える
  let prefersDarkMedia = null;
  function bindPrefersDarkListener(settings) {
    if (prefersDarkMedia || !window.matchMedia) return;
    prefersDarkMedia = window.matchMedia("(prefers-color-scheme: dark)");
    prefersDarkMedia.addEventListener?.("change", () => {
      if (currentSettings?.extensionEnabled === false) return;
      if (String(currentSettings?.themeMode || "system") !== "system") return;
      applyTheme(resolveEffective(currentSettings).settings);
    });
  }

  // Dark Reader検出 (theme.css のunpin用)。
  let darkReaderWatcherHandle = null;
  function ensureDarkReaderWatcher() {
    if (darkReaderWatcherHandle) return;
    darkReaderWatcherHandle = namespace.darkReaderWatcher?.start?.(document) ?? null;
  }

  let pollTimer = null;
  let lastRescanAt = 0;
  let visibilityBound = false;
  const RESCAN_MIN_GAP_MS = 60 * 1000;
  const RESUME_STALE_MS = 5 * 60 * 1000;

  // 既存calendar:ダッシュボードは MutationObserver 再描画に追従するが、
  // タブ開いたままの放置では再取得が起きないため定期rescanを足す (取得堅牢化)。
  function startDeadlinePolling(settings) {
    stopDeadlinePolling();
    const minutes = 10;
    pollTimer = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      if (currentSettings?.extensionEnabled === false) return;
      if (Date.now() - lastRescanAt < RESCAN_MIN_GAP_MS) return;
      lastRescanAt = Date.now();
      namespace.deadlineDashboard?.rescan?.();
    }, minutes * 60 * 1000);
    if (!visibilityBound) {
      visibilityBound = true;
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState !== "visible") return;
        if (currentSettings?.extensionEnabled === false) return;
        if (Date.now() - lastRescanAt < RESUME_STALE_MS) return;
        lastRescanAt = Date.now();
        namespace.deadlineDashboard?.rescan?.();
      });
    }
  }

  function stopDeadlinePolling() {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = null;
  }

  function stopAllFeatures() {
    stopProPreview({ rerender: false });
    namespace.deadlineDashboard?.stop?.();
    namespace.pageEnhancer?.restoreOriginalUi?.();
    namespace.pageEnhancer?.stop?.();
    stopDeadlinePolling();
    namespace.questionnaireCounter?.stop?.();
    namespace.questionnaireTimer?.stop?.();
    namespace.autoSave?.stop?.();
    namespace.outageDrafts?.stop?.();
    namespace.syllabusRefine?.stop?.();
    namespace.externalLinkOpener?.stop?.();
    namespace.sessionKeeper?.stop?.();
    namespace.updateWizard?.stop?.();
    namespace.updateNotice?.stop?.();
    namespace.earlyUx?.stop?.();
    darkReaderWatcherHandle?.stop?.();
    darkReaderWatcherHandle = null;
  }

  async function syncSettingsIfChanged() {
    const next = await getSettings();
    if (!initialized) {
      pendingSettings = next;
      namespace.earlyUx?.updateSettings?.(resolveEffective(next, { includePreview: false }).settings);
      return;
    }
    if (JSON.stringify(next) === JSON.stringify(currentSettings)) return;
    await applySettings(next);
  }

  // 設定・ライセンス・背景画像が別タブ (popup等) から変わった場合、スナップショットと適用状態を同期する
  try {
    chrome.storage?.onChanged?.addListener?.((changes, area) => {
      if (area !== "local") return;
      const settingsKey = namespace.constants?.storageKeys?.settings || "unipa.settings";
      const bgImageKey = namespace.constants?.storageKeys?.customBgImage || "unipa.custom.bg-image";
      if (changes?.[LICENSE_KEY]) {
        currentLicenseRecord = changes[LICENSE_KEY].newValue || null;
        if (getProAccess().proActive && isProPreviewActive()) {
          stopProPreview({ rerender: false });
        }
        if (initialized && currentSettings) {
          applySettings(currentSettings).catch(() => {});
        }
      }
      if (changes?.[settingsKey]) {
        syncSettingsIfChanged().catch(() => {});
      }
      if (changes?.[bgImageKey]) {
        const nextBg = changes[bgImageKey].newValue ?? "";
        const effSettings = currentSettings ? resolveEffective(currentSettings).settings : undefined;
        namespace.earlyUx?.refreshCustomBackground?.(effSettings, nextBg);
        namespace.pageEnhancer?.syncOfficialThemeBg?.(nextBg);
      }
    });
  } catch (_error) {
    /* メッセージ監視が使えない環境では無視 */
  }

  async function applySettings(settings, options = {}) {
    currentSettings = settings || {};
    const persistent = resolveEffective(currentSettings, { includePreview: false });
    const effective = resolveEffective(currentSettings, { includePreview: true });
    const effSettings = effective.settings;
    const enabled = effSettings.extensionEnabled !== false;
    namespace.utils.setDebugEnabled?.(effSettings.debugLoggingEnabled === true);
    // 次のページ遷移時に document_start で同期的に読めるように、プレビューを除いた永続設定のみ保存する
    namespace.earlyUx?.writeSnapshot?.(persistent.settings);
    if (!options.skipEarlySync) {
      applyUiMode(effSettings);
      applyTheme(effSettings);
      bindPrefersDarkListener(effSettings);
    }

    if (!enabled) {
      stopAllFeatures();
      return;
    }
    if (!options.skipEarlySync) ensureDarkReaderWatcher();
    if (isProPreviewActive()) renderProPreviewBar();
    else removeProPreviewBar();

    // 早期適用 (描画前のロゴ/科目色/設定ボタン) を起動する
    namespace.earlyUx?.start?.();

    namespace.externalLinkOpener?.setEnabled?.(effSettings.externalLinkNewTabEnabled !== false);
    if (effSettings.externalLinkNewTabEnabled !== false) namespace.externalLinkOpener?.start?.();
    else namespace.externalLinkOpener?.stop?.();

    namespace.pageEnhancer?.applySettings?.(effSettings, {
      persistSnapshot: !isProPreviewActive(),
      rawSettings: currentSettings
    });
    namespace.deadlineDashboard?.start?.();
    namespace.updateNotice?.start?.(effSettings);
    lastRescanAt = Date.now();
    startDeadlinePolling(effSettings);

    if (effSettings.autosaveEnabled) namespace.autoSave?.start?.(effSettings);
    else namespace.autoSave?.stop?.();

    // 起案メモは下書き設定とは独立に起動可とする
    if (effSettings.outageAutoSubmitEnabled !== false) namespace.outageDrafts?.start?.(effSettings);
    else namespace.outageDrafts?.stop?.();

    if (effSettings.questionnaireCharacterCountEnabled !== false) namespace.questionnaireCounter?.start?.();
    else namespace.questionnaireCounter?.stop?.();

    // 回答時間制限タイマーの停止 (設定ONのときのみ)
    namespace.questionnaireTimer?.start?.(effSettings);
    namespace.syllabusRefine?.start?.(effSettings);

    namespace.sessionKeeper?.start?.(effSettings);
  }

  async function start() {
    if (started || window.top !== window || !isLikelyUnipaPage()) return;
    started = true;

    const context = namespace.pageContext?.markDocument?.() || { route: "unknown", pathname: location.pathname };
    const [settings, licenseRecord] = await Promise.all([getSettings(), readLicenseRecord()]);
    currentLicenseRecord = licenseRecord;
    if (namespace.license?.isLicensingEnabled?.() && !getProAccess().proActive) {
      sendMessage({ type: messages.licenseStatus || "UNIPA_LICENSE_STATUS" })
        .then(async (res) => {
          if (!res?.active) return;
          const refreshed = await readLicenseRecord();
          if (!refreshed) return;
          currentLicenseRecord = refreshed;
          if (initialized && currentSettings) {
            await applySettings(currentSettings);
          }
        })
        .catch(() => null);
    }
    // wizardより先にlog有効化 (resume内tickはapplySettings前に走り無音になるため)
    namespace.utils.setDebugEnabled?.(settings?.debugLoggingEnabled === true);
    // テーマ・タイマー停止などの即時反映が必要な処理は SW の pageSeen 応答を待たずに起動する
    currentSettings = settings || {};
    const initialEffective = resolveEffective(currentSettings).settings;
    applyUiMode(initialEffective);
    applyTheme(initialEffective);
    bindPrefersDarkListener();
    if (initialEffective.extensionEnabled !== false) {
      ensureDarkReaderWatcher();
      namespace.questionnaireTimer?.start?.(initialEffective);
    }

    const wizardActive = (() => {
      try {
        return sessionStorage.getItem("unipa.update.wizard.active") === "1";
      } catch (_error) {
        return false;
      }
    })();
    const shouldAwaitPageSeen =
      settings.extensionEnabled !== false &&
      !wizardActive &&
      ["browser-start", "every-login"].includes(String(settings?.autoQuestionnaireRefreshMode || "off")) &&
      context.route !== "login" &&
      context.route !== "unknown";
    const pageSeenPromise = settings.extensionEnabled === false
      ? Promise.resolve(null)
      : sendMessage({ type: messages.pageSeen, context }, { retries: 2 })
          .then((res) => {
            if (res?.ok) return res;
            return new Promise((resolve) => setTimeout(resolve, 400))
              .then(() => sendMessage({ type: messages.pageSeen, context }, { retries: 1 }));
          })
          .catch(() => null);
    // 自動更新が不要なページや巡回中は SW 応答を待たずに即座に UI・ウィザードを起動する
    const pageSeenResult = shouldAwaitPageSeen ? await pageSeenPromise : null;
    // wizardを先に起動しパネルを出す。後続の自動展開がwizard検出で停止できる。
    const effectiveSettings = pendingSettings || settings;
    const hadPending = Boolean(pendingSettings);
    pendingSettings = null;
    if (effectiveSettings.extensionEnabled !== false) {
      let startGuide = Boolean(pageSeenResult?.startUpdateGuide);
      if (startGuide) {
        const noticePending = await namespace.updateNotice?.shouldShow?.().catch?.(() => false);
        if (noticePending) startGuide = false;
      }
      if (startGuide) await namespace.updateWizard?.start?.({ source: "automatic-login" });
      else await namespace.updateWizard?.resume?.();
      // DL実行中の遷移で文脈が死ぬため、再読込後に再開する
      await namespace.updateWizard?.resumeDownload?.();
    }
    await applySettings(effectiveSettings, { skipEarlySync: !hadPending });
    initialized = true;
    if (pendingSettings) {
      const latest = pendingSettings;
      pendingSettings = null;
      await applySettings(latest);
    }
    namespace.utils.debugLog?.("main", "起動", {
      route: context.route,
      extensionEnabled: currentSettings.extensionEnabled !== false
    });
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || !message.type) return false;

    if (message.type === "SETTINGS_UPDATED") {
      Promise.all([getSettings(), readLicenseRecord()])
        .then(([next, licenseRecord]) => {
          currentLicenseRecord = licenseRecord;
          if (!initialized) {
            pendingSettings = next;
            namespace.earlyUx?.updateSettings?.(resolveEffective(next, { includePreview: false }).settings);
            return;
          }
          return applySettings(next);
        })
        .then(() => sendResponse?.({ ok: true }))
        .catch(() => sendResponse?.({ ok: false }));
      return true;
    }

    if (message.type === messages.proPreview) {
      if (currentSettings?.extensionEnabled === false) {
        sendResponse?.({ ok: false, reason: "extension-disabled" });
        return false;
      }
      if (message.action === "stop") {
        stopProPreview();
        sendResponse?.({ ok: true, active: false });
        return false;
      }
      const res = startProPreview(message.features, { durationMs: message.durationMs });
      const route = namespace.pageContext?.detectPageType?.() || document.documentElement.dataset.unipaPage || "";
      sendResponse?.({ ...res, route });
      return false;
    }

    if (message.type === messages.navigateRoute) {
      if (currentSettings?.extensionEnabled === false) {
        sendResponse?.({ ok: false, reason: "extension-disabled" });
        return false;
      }
      Promise.resolve(namespace.pageContext?.activateRoute?.(message.route))
        .then((result) => sendResponse?.(result || { ok: false }))
        .catch(() => sendResponse?.({ ok: false }));
      return true;
    }

    return false;
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
})();
