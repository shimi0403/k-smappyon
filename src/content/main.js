;(function () {
  const namespace = globalThis.UnipaExt || {};
  namespace.build = "20261017-2.2.0";
  const { messages } = namespace.constants;
  const { getSettings, sendMessage } = namespace.storage;
  const { isLikelyUnipaPage } = namespace.selectors;
  let started = false;
  let currentSettings = null;


  function applyUiScale(settings, enabled) {
    const html = document.documentElement;
    const scale = Math.min(115, Math.max(75, Number(settings?.uiScale) || 100));
    if (enabled) {
      html.style.setProperty("zoom", String(scale / 100));
    } else {
      html.style.removeProperty("zoom");
    }
  }

  function applyUiMode(settings) {
    const enabled = settings?.extensionEnabled !== false;
    const html = document.documentElement;
    html.dataset.unipaExtensionEnabled = enabled ? "true" : "false";
    html.dataset.unipaOriginalUi = enabled ? "false" : "true";
    applyUiScale(settings, enabled);
  }

  // MD3風テーマの適用。配色は themeMode (light/dark/system)。
  // Dark Reader 等が有効なときは CSS 側で自前ダークを効かせない (DR優先)。
  // modernUiEnabled=false なら legacy 属性となり theme.css は効かない。
  function applyTheme(settings) {
    const prefersDark = Boolean(window.matchMedia?.("(prefers-color-scheme: dark)")?.matches);
    namespace.themeUtils?.applyThemeAttributes?.(document.documentElement, settings, prefersDark);
  }

  // system 追従: OSの配色設定が変わったら切り替える
  let prefersDarkMedia = null;
  function bindPrefersDarkListener(settings) {
    if (prefersDarkMedia || !window.matchMedia) return;
    prefersDarkMedia = window.matchMedia("(prefers-color-scheme: dark)");
    prefersDarkMedia.addEventListener?.("change", () => {
      if (currentSettings?.modernUiEnabled === false) return;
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
    const minutes = Math.min(60, Math.max(2, Number(settings?.deadlineScanIntervalMinutes) || 10));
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
    namespace.pageEnhancer?.restoreOriginalUi?.();
    namespace.pageEnhancer?.stop?.();
    namespace.deadlineDashboard?.stop?.();
    stopDeadlinePolling();
    namespace.submissionValidator?.stop?.();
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

  // 設定が別タブ (popup等) から変わった場合、スナップショットを即更新して
  // 次のページ表示から新しい配色・設定になる
  try {
    chrome.runtime?.onMessage?.addListener?.((message) => {
      if (message?.type !== "unipa.settings-changed" || !message.settings) return;
      namespace.earlyUx?.updateSettings?.(message.settings);
    });
  } catch (_error) {
    /* メッセージ監視が使えない環境では無視 */
  }

  async function applySettings(settings) {
    currentSettings = settings || {};
    const enabled = currentSettings.extensionEnabled !== false;
    namespace.utils.setDebugEnabled?.(currentSettings.debugLoggingEnabled === true);
    // 次のページ遷移時に document_start で同期的に読めるように設定スナップショットを残す
    namespace.earlyUx?.writeSnapshot?.(currentSettings);
    applyUiMode(currentSettings);
    applyTheme(currentSettings);
    bindPrefersDarkListener(currentSettings);
    ensureDarkReaderWatcher();

    if (!enabled) {
      stopAllFeatures();
      return;
    }

    // 早期適用 (描画前のロゴ/科目色/設定ボタン) を起動する
    namespace.earlyUx?.start?.();

    namespace.externalLinkOpener?.setEnabled?.(currentSettings.externalLinkNewTabEnabled !== false);
    if (currentSettings.externalLinkNewTabEnabled !== false) namespace.externalLinkOpener?.start?.();
    else namespace.externalLinkOpener?.stop?.();

    namespace.pageEnhancer?.applySettings?.(currentSettings);
    namespace.deadlineDashboard?.start?.();
    namespace.updateNotice?.start?.(currentSettings);
    lastRescanAt = Date.now();
    startDeadlinePolling(currentSettings);

    if (currentSettings.autosaveEnabled) namespace.autoSave?.start?.(currentSettings);
    else namespace.autoSave?.stop?.();

    // 起案メモは下書き設定とは独立に起動可とする
    if (currentSettings.outageAutoSubmitEnabled !== false) namespace.outageDrafts?.start?.(currentSettings);
    else namespace.outageDrafts?.stop?.();

    if (currentSettings.submissionValidationEnabled !== false) namespace.submissionValidator?.start?.(currentSettings);
    else namespace.submissionValidator?.stop?.();

    if (currentSettings.questionnaireCharacterCountEnabled !== false) namespace.questionnaireCounter?.start?.();
    else namespace.questionnaireCounter?.stop?.();

    // 回答時間制限タイマーの停止 (設定ONのときのみ)
    namespace.questionnaireTimer?.start?.(currentSettings);
    namespace.syllabusRefine?.start?.(currentSettings);

    if (currentSettings.keepaliveEnabled) namespace.sessionKeeper?.start?.(currentSettings);
    else namespace.sessionKeeper?.stop?.();
  }

  async function start() {
    if (started || window.top !== window || !isLikelyUnipaPage()) return;
    started = true;

    const context = namespace.pageContext?.markDocument?.() || { route: "unknown", pathname: location.pathname };
    const settings = await getSettings();
    // wizardより先にlog有効化 (resume内tickはapplySettings前に走り無音になるため)
    namespace.utils.setDebugEnabled?.(settings?.debugLoggingEnabled === true);
    const pageSeenResult = await sendMessage({ type: messages.pageSeen, context });
    // wizardを先に起動しパネルを出す。後続の自動展開がwizard検出で停止できる。
    if (settings.extensionEnabled !== false) {
      if (pageSeenResult?.startUpdateGuide) await namespace.updateWizard?.start?.({ source: "automatic-login" });
      else await namespace.updateWizard?.resume?.();
      // DL実行中の遷移で文脈が死ぬため、再読込後に再開する
      await namespace.updateWizard?.resumeDownload?.();
    }
    await applySettings(settings);
    namespace.utils.debugLog?.("main", "起動", {
      route: context.route,
      extensionEnabled: settings.extensionEnabled !== false
    });
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {    if (!message || !message.type) return false;

    if (message.type === "SETTINGS_UPDATED") {
      getSettings().then(applySettings).then(() => sendResponse?.({ ok: true }));
      return true;
    }

    if (message.type === messages.navigateRoute) {
      if (currentSettings?.extensionEnabled === false) {
        sendResponse?.({ ok: false, reason: "extension-disabled" });
        return false;
      }
      Promise.resolve(namespace.pageContext?.activateRoute?.(message.route))
        .then((result) => sendResponse?.(result || { ok: false }));
      return true;
    }

    if (message.type === messages.updateWizardStart) {
      if (currentSettings?.extensionEnabled === false) {
        sendResponse?.({ ok: false, reason: "extension-disabled" });
        return false;
      }
      Promise.resolve(namespace.updateWizard?.start?.())
        .then((result) => sendResponse?.(result || { ok: false }));
      return true;
    }

    if (message.type === messages.updateWizardStop) {
      Promise.resolve(namespace.updateWizard?.stop?.())
        .then(() => sendResponse?.({ ok: true }));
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
