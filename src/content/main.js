;(function () {
  const namespace = globalThis.UnipaExt || {};
  namespace.build = namespace.utils?.getManifestVersion?.() || "";
  const { messages } = namespace.constants;
  const { getSettings, sendMessage } = namespace.storage;
  const { isLikelyUnipaPage } = namespace.selectors;
  let started = false;
  let initialized = false;
  let currentSettings = null;
  let pendingSettings = null;


  function applyUiMode(settings) {
    const enabled = settings?.extensionEnabled !== false;
    const html = document.documentElement;
    html.classList.toggle("unipa-ext-active", enabled);
    html.dataset.unipaExtensionEnabled = enabled ? "true" : "false";
    if (enabled && settings?.classProfileAutoExpandEnabled !== false) html.dataset.unipaCpAutoExpand = "true";
    else delete html.dataset.unipaCpAutoExpand;
    if (enabled && settings?.classProfileRefineEnabled !== false) html.dataset.unipaCpRefine = "true";
    else delete html.dataset.unipaCpRefine;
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
      applyTheme(currentSettings);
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
    namespace.onboardingGuide?.stop?.();
    namespace.earlyUx?.stop?.();
    darkReaderWatcherHandle?.stop?.();
    darkReaderWatcherHandle = null;
  }

  async function syncSettingsIfChanged() {
    const next = await getSettings();
    if (!initialized) {
      pendingSettings = next;
      namespace.earlyUx?.updateSettings?.(next);
      return;
    }
    if (JSON.stringify(next) === JSON.stringify(currentSettings)) return;
    await applySettings(next);
  }

  // 設定や背景画像が別タブ (popup等) から変わった場合、スナップショットと適用状態を同期する
  try {
    chrome.storage?.onChanged?.addListener?.((changes, area) => {
      if (area !== "local") return;
      const settingsKey = namespace.constants?.storageKeys?.settings || "unipa.settings";
      const bgImageKey = namespace.constants?.storageKeys?.customBgImage || "unipa.custom.bg-image";
      if (changes?.[settingsKey]) {
        syncSettingsIfChanged().catch(() => {});
      }
      if (changes?.[bgImageKey]) {
        const nextBg = changes[bgImageKey].newValue ?? "";
        namespace.earlyUx?.refreshCustomBackground?.(undefined, nextBg);
        namespace.pageEnhancer?.syncOfficialThemeBg?.(nextBg);
      }
    });
  } catch (_error) {
    /* メッセージ監視が使えない環境では無視 */
  }

  async function applySettings(settings, options = {}) {
    currentSettings = settings || {};
    const enabled = currentSettings.extensionEnabled !== false;
    namespace.utils.setDebugEnabled?.(currentSettings.debugLoggingEnabled === true);
    // 次のページ遷移時に document_start で同期的に読めるように設定スナップショットを残す
    namespace.earlyUx?.writeSnapshot?.(currentSettings);
    if (!options.skipEarlySync) {
      applyUiMode(currentSettings);
      applyTheme(currentSettings);
      bindPrefersDarkListener(currentSettings);
    }

    if (!enabled) {
      stopAllFeatures();
      return;
    }
    if (!options.skipEarlySync) ensureDarkReaderWatcher();

    // 早期適用 (描画前のロゴ/科目色/設定ボタン) を起動する
    namespace.earlyUx?.start?.();

    namespace.externalLinkOpener?.setEnabled?.(currentSettings.externalLinkNewTabEnabled !== false);
    if (currentSettings.externalLinkNewTabEnabled !== false) namespace.externalLinkOpener?.start?.();
    else namespace.externalLinkOpener?.stop?.();

    namespace.pageEnhancer?.applySettings?.(currentSettings);
    namespace.deadlineDashboard?.start?.();
    namespace.updateNotice?.start?.(currentSettings);
    namespace.onboardingGuide?.start?.(currentSettings, { onSettingsApplied: applySettings });
    lastRescanAt = Date.now();
    startDeadlinePolling(currentSettings);

    if (currentSettings.autosaveEnabled) namespace.autoSave?.start?.(currentSettings);
    else namespace.autoSave?.stop?.();

    // 起案メモは下書き設定とは独立に起動可とする
    if (currentSettings.outageAutoSubmitEnabled !== false) namespace.outageDrafts?.start?.(currentSettings);
    else namespace.outageDrafts?.stop?.();

    if (currentSettings.questionnaireCharacterCountEnabled !== false) namespace.questionnaireCounter?.start?.();
    else namespace.questionnaireCounter?.stop?.();

    // 回答時間制限タイマーの停止 (設定ONのときのみ)
    namespace.questionnaireTimer?.start?.(currentSettings);
    namespace.syllabusRefine?.start?.(currentSettings);

    namespace.sessionKeeper?.start?.(currentSettings);
  }

  async function start() {
    if (started || window.top !== window || !isLikelyUnipaPage()) return;
    started = true;

    const context = namespace.pageContext?.markDocument?.() || { route: "unknown", pathname: location.pathname };
    const settings = await getSettings();
    // wizardより先にlog有効化 (resume内tickはapplySettings前に走り無音になるため)
    namespace.utils.setDebugEnabled?.(settings?.debugLoggingEnabled === true);
    // テーマ・タイマー停止などの即時反映が必要な処理は SW の pageSeen 応答を待たずに起動する
    currentSettings = settings || {};
    applyUiMode(currentSettings);
    applyTheme(currentSettings);
    bindPrefersDarkListener();
    if (currentSettings.extensionEnabled !== false) {
      ensureDarkReaderWatcher();
      namespace.questionnaireTimer?.start?.(currentSettings);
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
      if (pageSeenResult?.startUpdateGuide) await namespace.updateWizard?.start?.({ source: "automatic-login" });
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
      getSettings()
        .then((next) => {
          if (!initialized) {
            pendingSettings = next;
            namespace.earlyUx?.updateSettings?.(next);
            return;
          }
          return applySettings(next);
        })
        .then(() => sendResponse?.({ ok: true }))
        .catch(() => sendResponse?.({ ok: false }));
      return true;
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
