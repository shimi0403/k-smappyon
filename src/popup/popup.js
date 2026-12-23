(() => {
  "use strict";

  const SETTINGS_KEY = "unipa.settings";
  if (new URLSearchParams(location.search).get("embedded") === "1") {
    document.documentElement.dataset.embedded = "true";
  }
  const BG_IMAGE_KEY = globalThis.UnipaExt?.constants?.storageKeys?.customBgImage || "unipa.custom.bg-image";
  const LICENSE_KEY = globalThis.UnipaExt?.constants?.storageKeys?.licenseState || "ksmappyon.license.state";
  const CUSTOM_THEME_PRESETS = Object.freeze([...(globalThis.UnipaExt?.constants?.customThemePresets || [])]);
  const COLOR_SETTING_KEYS = Object.freeze(["customThemeBg", "customThemeSurface", "customThemeText", "customThemeAccent"]);
  const defaults = Object.freeze({ ...(globalThis.UnipaExt?.constants?.defaults || {}) });
  const BACKUP_KEYS = [
    SETTINGS_KEY,
    BG_IMAGE_KEY,
    "revertedTasks", "submittedCache",
    "unipa.hidden.portal-items", "unipa.questionnaire.course-map"
  ];
  const settingIds = Object.keys(defaults).filter((id) => document.getElementById(id));
  const MIGRATION_FLAGS = {
    autoRefreshModeOffMigrated20261021: true,
    cpAutoExpandOnMigrated20261118: true,
    lockResetMigrated: true
  };
  const ENUM_OPTIONS = Object.freeze({
    themeMode: ["system", "light", "dark"],
    dashboardSize: ["compact", "normal", "large"],
    autoQuestionnaireRefreshMode: ["off", "browser-start", "every-login"]
  });
  const ALLOWED_CLEANUP_DAYS = new Set([0, 1, 3, 7, 14]);
  const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
  let saveTimer = null;
  let rowBadgeTimer = null;
  let statusHideTimer = null;
  let latestSettings = { ...defaults };
  let hasStoredBgImage = false;
  let storedBgImageDataUrl = "";
  let undoSnapshot = null;
  let modifiedOnlyActive = false;
  let currentLicenseRecord = null;
  let currentProAccess = globalThis.UnipaExt?.license?.isLicensingEnabled?.()
    ? { licensingEnabled: true, proActive: false, customTheme: false, customBg: false, dashboard: false }
    : { licensingEnabled: false, proActive: true, customTheme: true, customBg: true, dashboard: true };
  const popupPreview = {
    active: false,
    features: new Set(),
    timer: null,
    expiresAt: 0
  };
  const $ = (id) => document.getElementById(id);

  // 親設定がOFFのとき無効化する従属関係テーブル。配列順に評価し、最初に一致した理由を表示する。
  const DEPENDENCY_RULES = [
    {
      when: (s) => s.extensionEnabled === false,
      ids: () => settingIds.filter((id) => id !== "extensionEnabled"),
      skipRowReason: true,
      reason: "k-smappyon全体がOFFのため無効です"
    },
    {
      when: (s) => s.customThemeEnabled === true && !(s.customBgEnabled === true && s.customBgAutoThemeEnabled === true),
      ids: ["themeMode"],
      reason: "「カスタムカラー」がONのため固定（背景色から自動判定）"
    },
    {
      when: (s) => s.customThemeEnabled === false,
      ids: [...COLOR_SETTING_KEYS],
      groupId: "group-custom-theme",
      reason: "「カスタムカラー」がOFFのため無効"
    },
    {
      when: (s) => s.customBgEnabled === false,
      ids: ["customBgAutoThemeEnabled", "customBgScale", "customBgOverlayOpacity", "customBgBlur", "customBgPanelOpacity", "customBgPositionX", "customBgPositionY"],
      groupId: "group-custom-bg",
      reason: "「背景画像」がOFFのため無効"
    },
    {
      when: (s) => s.showImportantTab === false,
      ids: ["portalConsolidationEnabled"],
      reason: "「重要タブを隠す」がONのため無効"
    },
    {
      when: (s) => s.dashboardEnabled === false,
      ids: [
        "dashboardSize",
        "dashboardShowTasks", "dashboardShowQuestionnaires",
        "dashboardShowTests", "dashboardShowAttendance", "dashboardShowSubmitted"
      ],
      groupId: "group-dashboard-contents",
      reason: "「学習ダッシュボード」がOFFのため無効"
    },
    {
      when: (s) => s.portalLessonBoxEnabled === false,
      ids: ["portalLessonColumns"],
      reason: "「授業をカード表示」がOFFのため無効"
    },
    {
      when: (s) => s.autosaveEnabled === false,
      ids: ["autosaveInterval"],
      reason: "「下書きの自動保存」がOFFのため無効"
    },
    {
      when: (s) => s.showTopMenuContainer === false,
      ids: [
        "topMenuRefineEnabled",
        "showTopMenuCommon", "showTopMenuAcademic", "showTopMenuRegistration",
        "showTopMenuAttendance", "showTopMenuCareer"
      ],
      groupId: "group-top-menu",
      reason: "「上部メニュー全体を隠す」がONのため無効"
    }
  ];

  function clampNumber(value, min, max, fallback) {
    const number = Number(value);
    return Math.min(max, Math.max(min, Number.isFinite(number) ? number : fallback));
  }

  function resolveMatchingPresetId(settings) {
    const sanitize = globalThis.UnipaExt?.themeUtils?.sanitizeHexColor || ((v, f) => v || f);
    const bg = sanitize(settings?.customThemeBg, defaults.customThemeBg);
    const surface = sanitize(settings?.customThemeSurface, defaults.customThemeSurface);
    const text = sanitize(settings?.customThemeText, defaults.customThemeText);
    const accent = sanitize(settings?.customThemeAccent, defaults.customThemeAccent);
    const match = CUSTOM_THEME_PRESETS.find((p) =>
      p.bg.toLowerCase() === bg
      && p.surface.toLowerCase() === surface
      && p.text.toLowerCase() === text
      && p.accent.toLowerCase() === accent
    );
    return match ? match.id : "custom";
  }

  function sanitizeSettingsObject(raw) {
    const next = { ...defaults };
    const sanitizeColor = globalThis.UnipaExt?.themeUtils?.sanitizeHexColor || ((v, f) => (/^#[0-9a-f]{6}$/i.test(String(v || "")) ? String(v).toLowerCase() : f));
    if (raw && typeof raw === "object") {
      Object.keys(defaults).forEach((key) => {
        if (!(key in raw)) return;
        const val = raw[key];
        const def = defaults[key];
        if (typeof def === "boolean") {
          if (typeof val === "boolean") next[key] = val;
        } else if (typeof def === "number") {
          if (Number.isFinite(Number(val))) next[key] = Number(val);
        } else if (typeof val === "string") {
          const allowed = ENUM_OPTIONS[key];
          if (!allowed || allowed.includes(val)) next[key] = val;
        }
      });
    }
    COLOR_SETTING_KEYS.forEach((key) => {
      next[key] = sanitizeColor(next[key], defaults[key]);
    });
    const allowedPresets = new Set([...CUSTOM_THEME_PRESETS.map((p) => p.id), "custom", "auto-bg"]);
    next.customThemePreset = allowedPresets.has(next.customThemePreset)
      ? next.customThemePreset
      : resolveMatchingPresetId(next);
    next.customBgOverlayOpacity = Math.round(clampNumber(next.customBgOverlayOpacity, 0, 85, defaults.customBgOverlayOpacity));
    next.customBgBlur = Math.round(clampNumber(next.customBgBlur, 0, 12, defaults.customBgBlur));
    next.customBgPanelOpacity = Math.round(clampNumber(next.customBgPanelOpacity, 65, 100, defaults.customBgPanelOpacity));
    next.customBgPositionX = Math.round(clampNumber(next.customBgPositionX, -50, 150, defaults.customBgPositionX));
    next.customBgPositionY = Math.round(clampNumber(next.customBgPositionY, -50, 150, defaults.customBgPositionY));
    next.customBgScale = Math.round(clampNumber(next.customBgScale, 40, 250, defaults.customBgScale));
    next.autosaveInterval = clampNumber(next.autosaveInterval, 10, 600, defaults.autosaveInterval);
    next.cleanupDays = ALLOWED_CLEANUP_DAYS.has(Number(next.cleanupDays)) ? Number(next.cleanupDays) : defaults.cleanupDays;
    next.attendanceMinimumRate = clampNumber(next.attendanceMinimumRate, 1, 100, defaults.attendanceMinimumRate);
    next.defaultClassSessions = clampNumber(next.defaultClassSessions, 1, 40, defaults.defaultClassSessions);
    next.classProfileSidebarFontSize = Math.round(clampNumber(next.classProfileSidebarFontSize, 12, 22, defaults.classProfileSidebarFontSize));
    next.portalLessonColumns = globalThis.UnipaExt?.themeUtils?.clampLessonColumns?.(next.portalLessonColumns, defaults.portalLessonColumns)
      ?? Math.round(clampNumber(next.portalLessonColumns, 1, 10, defaults.portalLessonColumns));
    return { ...next, ...MIGRATION_FLAGS };
  }

  function setMessage(text, tone = "info") {
    const bar = $("saveStatusBar");
    const element = $("message");
    if (!element) return;
    clearTimeout(statusHideTimer);
    const hasText = Boolean(String(text || "").trim());
    const isError = tone === "error" || tone === true;
    const isSaved = tone === "saved";
    element.textContent = text || "";
    element.classList.toggle("is-error", isError);
    element.classList.toggle("is-saved", isSaved);
    if (bar) {
      bar.classList.toggle("is-idle", !hasText && !undoSnapshot);
      bar.classList.toggle("is-error-bar", isError);
    }
    if (hasText && !undoSnapshot && !isError) {
      statusHideTimer = setTimeout(() => {
        if (!undoSnapshot && bar) bar.classList.add("is-idle");
      }, 3500);
    }
  }

  function getSettingLabelText(id) {
    const row = $(id)?.closest("label");
    if (!row) return "";
    const target = row.querySelector("strong") || row.querySelector(":scope > span");
    if (!target) return "";
    return Array.from(target.childNodes)
      .filter((n) => n.nodeType === Node.TEXT_NODE)
      .map((n) => n.textContent.trim())
      .join("")
      .trim();
  }

  function showRowSavedBadges(changedIds) {
    clearTimeout(rowBadgeTimer);
    document.querySelectorAll(".save-badge").forEach((node) => node.remove());
    if (!changedIds.length) return;
    changedIds.forEach((id) => {
      const row = $(id)?.closest("label");
      const target = row?.querySelector("strong") || row?.querySelector(":scope > span");
      if (!target) return;
      const badge = document.createElement("span");
      badge.className = "save-badge";
      badge.textContent = "保存済み";
      const anchor = target.querySelector("small, .setting-reason");
      if (anchor) target.insertBefore(badge, anchor);
      else target.append(badge);
    });
    rowBadgeTimer = setTimeout(() => {
      document.querySelectorAll(".save-badge").forEach((node) => node.remove());
    }, 1800);
  }

  function renderExtensionState(enabled) {
    const active = enabled !== false;
    const status = $("extensionStatusText");
    const input = $("extensionEnabled");
    if (input) {
      input.checked = active;
      input.setAttribute("aria-checked", String(active));
    }
    if (status) status.textContent = active ? "ON" : "OFF";
    document.body.classList.toggle("is-extension-disabled", !active);
  }

  // popup自身にもテーマ属性・カスタムカラー変数を付与（未認証時はプレビュー中のみ反映し、終了後は即座に元へ戻す）。
  function applyPopupTheme(settings) {
    latestSettings = { ...defaults, ...(settings || {}) };
    const themeUtils = globalThis.UnipaExt?.themeUtils;
    if (!themeUtils || !document.body) return;
    const lic = globalThis.UnipaExt?.license;
    const previewFlags = {
      customTheme: popupPreview.features.has("customTheme"),
      customBg: popupPreview.features.has("customBg"),
      dashboard: popupPreview.features.has("dashboard")
    };
    const effective = lic?.applyFeatureGate
      ? lic.applyFeatureGate(latestSettings, currentLicenseRecord, previewFlags).settings
      : latestSettings;
    const prefersDark = Boolean(window.matchMedia?.("(prefers-color-scheme: dark)")?.matches);
    themeUtils.applyThemeAttributes(document.body, effective, prefersDark, { popup: true });
  }

  function startPopupThemePreview(features = ["customTheme"], { durationMs } = {}) {
    if (currentProAccess?.customTheme && currentProAccess?.customBg && currentProAccess?.dashboard) return;
    const list = (Array.isArray(features) ? features : [features]).filter(Boolean);
    list.forEach((f) => popupPreview.features.add(f));
    if (popupPreview.features.has("customTheme")) {
      popupPreview.active = true;
    }
    const ms = Math.min(120000, Math.max(200, Number(durationMs) || (globalThis.UnipaExt?.license?.PRO_PREVIEW_DURATION_MS || 30000)));
    const wasActive = popupPreview.active && popupPreview.expiresAt > Date.now();
    if (!wasActive) {
      popupPreview.expiresAt = Date.now() + ms;
      clearTimeout(popupPreview.timer);
      popupPreview.timer = setTimeout(() => {
        stopPopupThemePreview({ syncPage: true });
      }, ms);
    }
    applyPopupTheme(latestSettings);
    syncProFeatureUi();
  }

  async function stopPopupThemePreview({ silent = false, syncPage = false } = {}) {
    clearTimeout(popupPreview.timer);
    popupPreview.timer = null;
    popupPreview.expiresAt = 0;
    const hadAny = popupPreview.active || popupPreview.features.size > 0;
    popupPreview.active = false;
    popupPreview.features.clear();
    applyPopupTheme(latestSettings);
    syncProFeatureUi();
    if (syncPage) {
      try {
        const tabs = await chrome.tabs.query({ url: "*://ksmapy.kokugakuin.ac.jp/*" });
        const msgType = globalThis.UnipaExt?.constants?.messages?.proPreview || "UNIPA_PRO_PREVIEW";
        await Promise.allSettled(
          tabs.filter((t) => t.id != null).map((t) => chrome.tabs.sendMessage(t.id, { type: msgType, action: "stop" }))
        );
      } catch (_error) {}
    }
    if (!silent && hadAny) {
      setMessage("プレビューを終了し、標準テーマへ戻しました", "info");
    }
  }

  function stopPopupPreviewFeature(featureKey) {
    if (!popupPreview.features.has(featureKey)) return;
    popupPreview.features.delete(featureKey);
    if (popupPreview.features.size === 0) {
      stopPopupThemePreview({ silent: true, syncPage: true });
      return;
    }
    popupPreview.active = popupPreview.features.has("customTheme");
    applyPopupTheme(latestSettings);
    syncProFeatureUi();
  }

  function bindPopupSchemeListener() {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener?.("change", () => {
      if (String(latestSettings?.themeMode || "system") !== "system") return;
      if (latestSettings?.customBgAutoThemeEnabled === true && storedBgImageDataUrl) {
        reextractAutoThemeForCurrentMode({ showMessage: false });
        return;
      }
      applyPopupTheme(latestSettings);
    });
  }

  function isFullPageView() {
    if (window.top !== window) return false;
    return new URLSearchParams(location.search).get("view") === "full" || window.matchMedia("(min-width: 860px)").matches;
  }

  function areAllDetailsOpen() {
    const details = Array.from(document.querySelectorAll("details.settings-section[data-detail-group='true']"));
    return details.length > 0 && details.every((section) => section.open);
  }

  function syncToggleDetailsButton() {
    const btn = $("toggleDetailsButton");
    if (!btn) return;
    const full = isFullPageView();
    btn.hidden = !full;
    if (full) btn.textContent = areAllDetailsOpen() ? "詳細を閉じる" : "詳細をすべて開く";
  }

  function initializeViewMode() {
    const full = isFullPageView();
    document.body.classList.toggle("is-full-page", full);
    if ($("openFullSettingsButton")) $("openFullSettingsButton").hidden = full;
    const viaFullView = window.top === window && new URLSearchParams(location.search).get("view") === "full";
    if ($("openPopupButton")) $("openPopupButton").hidden = !viaFullView;
    syncToggleDetailsButton();
  }

  async function openExtensionTab(relativePath) {
    const url = chrome.runtime.getURL(relativePath);
    let opened = false;
    if (chrome.tabs?.create) {
      try {
        await chrome.tabs.create({ url });
        opened = true;
      } catch (_error) {}
    }
    if (!opened) {
      window.open(url, "_blank", "noopener");
    }
    if (window.top !== window) {
      try { window.parent?.postMessage({ type: "UNIPA_CLOSE_SETTINGS_OVERLAY" }, "*"); } catch (_error) {}
    } else if (!isFullPageView()) {
      window.close();
    }
  }

  function openFullSettings() {
    return openExtensionTab("src/popup/popup.html?view=full");
  }

  function openFeaturesPage() {
    return openExtensionTab("src/features/features.html");
  }

  function openUpdateInfo() {
    return openExtensionTab("src/welcome/welcome.html?mode=update");
  }

  async function openPopupView() {
    if (chrome.action?.openPopup) {
      try {
        await chrome.action.openPopup();
        if (isFullPageView()) window.close();
        return;
      } catch (_error) {}
    }
    setMessage("ツールバーのk-smappyonアイコンを押すとポップアップを開けます。");
  }

  function isInvertedControl(input) {
    return input?.dataset?.invert === "true";
  }

  function readControl(id) {
    const input = $(id);
    if (!input) return defaults[id];
    if (typeof defaults[id] === "boolean") {
      return isInvertedControl(input) ? !input.checked : input.checked;
    }
    if (typeof defaults[id] === "number") {
      if (String(input.value ?? "").trim() === "") return defaults[id];
      const num = Number(input.value);
      return Number.isFinite(num) ? num : defaults[id];
    }
    return input.value;
  }

  function setRowReason(row, reasonText) {
    if (!row) return;
    const existing = row.querySelector(".setting-reason");
    if (!reasonText) {
      existing?.remove();
      return;
    }
    const target = existing || document.createElement("span");
    target.className = "setting-reason";
    target.textContent = reasonText;
    if (!existing) {
      const wrap = row.querySelector(":scope > span");
      if (wrap) wrap.append(target);
    }
  }

  function setGroupReason(groupId, reasonText) {
    const group = $(groupId);
    if (!group) return;
    const existing = group.querySelector(".group-reason");
    if (!reasonText) {
      existing?.remove();
      group.classList.remove("is-dimmed");
      return;
    }
    group.classList.add("is-dimmed");
    const note = existing || document.createElement("p");
    note.className = "group-reason";
    note.textContent = reasonText;
    if (!existing) {
      const firstChild = group.firstElementChild;
      if (firstChild?.classList?.contains("nested-settings__title")) {
        firstChild.insertAdjacentElement("afterend", note);
      } else {
        group.prepend(note);
      }
    }
  }

  // 折りたたみ見出しの構造化（タイトル + ON件数ピル + シェブロン）
  function decorateSummaries() {
    document.querySelectorAll("details.settings-section > summary").forEach((summary) => {
      if (summary.querySelector(".summary-title")) return;
      const text = summary.textContent.trim();
      summary.textContent = "";
      const title = document.createElement("span");
      title.className = "summary-title";
      title.textContent = text;
      const meta = document.createElement("span");
      meta.className = "summary-meta";
      if (summary.parentElement?.dataset?.detailGroup === "true") {
        const count = document.createElement("span");
        count.className = "summary-count";
        meta.append(count);
      }
      const chevron = document.createElement("span");
      chevron.className = "summary-chevron";
      chevron.setAttribute("aria-hidden", "true");
      meta.append(chevron);
      summary.append(title, meta);
    });
  }

  function updateSummaryCounts() {
    document.querySelectorAll("details.settings-section[data-detail-group='true']").forEach((section) => {
      const badge = section.querySelector(":scope > summary .summary-count");
      if (!badge) return;
      const checks = Array.from(section.querySelectorAll("input[type='checkbox']"));
      if (!checks.length) {
        badge.hidden = true;
        return;
      }
      const activeCount = checks.filter((el) => el.checked && !el.disabled).length;
      badge.hidden = false;
      badge.textContent = `${activeCount}/${checks.length} ON`;
      badge.classList.toggle("has-active", activeCount > 0);
    });
  }

  async function commitSettings(next, { lockedKeys = [], forceTabRefresh = false } = {}) {
    await chrome.storage.local.set({ [SETTINGS_KEY]: next });
    updateUndoButton();
    renderExtensionState(next.extensionEnabled !== false);
    applyPopupTheme(next);
    renderSettings(next, lockedKeys);
    await notifySettingsChanged({ forceTabRefresh });
  }

  function applyControlStates(settings, lockedKeys) {
    const locked = new Set(lockedKeys || []);
    const inactiveById = new Map();
    const groupReasons = new Map();

    DEPENDENCY_RULES.forEach((rule) => {
      if (!rule.when(settings)) return;
      const targetIds = typeof rule.ids === "function" ? rule.ids() : rule.ids;
      targetIds.forEach((id) => {
        if (!inactiveById.has(id)) {
          inactiveById.set(id, {
            reason: rule.reason,
            grouped: Boolean(rule.groupId),
            skipRowReason: Boolean(rule.skipRowReason)
          });
        }
      });
      if (rule.groupId && !groupReasons.has(rule.groupId)) {
        groupReasons.set(rule.groupId, rule.reason);
      }
    });

    ["group-dashboard-contents", "group-top-menu", "group-custom-theme", "group-custom-bg"].forEach((gid) => {
      setGroupReason(gid, groupReasons.get(gid) || "");
    });

    const customThemeOn = settings?.customThemeEnabled === true;
    const customBgOn = settings?.customBgEnabled === true;
    const customAutoActive = customThemeOn && customBgOn && settings?.customBgAutoThemeEnabled === true;
    $("group-custom-theme")?.classList.toggle("is-collapsed", !customThemeOn);
    $("group-custom-bg")?.classList.toggle("is-collapsed", !customBgOn);
    const autoNotice = $("customThemeAutoNotice");
    if (autoNotice) autoNotice.hidden = !customAutoActive;
    const themeModeHint = $("themeModeHint");
    if (themeModeHint) {
      themeModeHint.textContent = customBgOn && settings?.customBgAutoThemeEnabled === true
        ? "画像から自動配色する際の明るさ基準"
        : "画面の基本配色";
    }
    syncCustomBgSummaryNote(settings);

    const extDisabled = settings?.extensionEnabled === false;
    document.querySelectorAll("#customThemePresetList .theme-preset-chip").forEach((chip) => {
      chip.disabled = extDisabled;
    });
    if ($("customBgSelectButton")) $("customBgSelectButton").disabled = extDisabled;
    if ($("customBgClearButton")) $("customBgClearButton").disabled = extDisabled || !hasStoredBgImage;

    settingIds.forEach((id) => {
      const input = $(id);
      if (!input) return;
      const row = input.closest("label");
      const isLocked = locked.has(id);
      const dep = inactiveById.get(id);
      const reason = isLocked ? "「公式表示設定を固定」がONのため固定中" : (dep?.reason || "");
      const kind = isLocked ? "locked" : (dep ? "parent" : "");

      input.disabled = Boolean(kind);
      if (kind) {
        input.dataset.inactiveKind = kind;
        input.dataset.inactiveReason = reason;
      } else {
        delete input.dataset.inactiveKind;
        delete input.dataset.inactiveReason;
      }
      if (row) {
        row.classList.toggle("is-locked", kind === "locked");
        row.classList.toggle("is-dimmed", kind === "parent");
        if (reason) row.title = reason;
        else row.removeAttribute("title");
      }
      if (reason) input.title = reason;
      else input.removeAttribute("title");

      const showInlineReason = Boolean(reason) && (kind === "locked" || (!dep?.grouped && !dep?.skipRowReason));
      setRowReason(row, showInlineReason ? reason : "");
    });
    syncProFeatureUi();
  }

  function isSettingModified(id, settings = latestSettings) {
    if (!id || id === "extensionEnabled" || !(id in defaults)) return false;
    const defVal = defaults[id];
    const curVal = settings?.[id];
    if (curVal === undefined) return false;
    if (typeof defVal === "boolean") return Boolean(curVal) !== defVal;
    if (typeof defVal === "number") return Number(curVal) !== defVal;
    if (COLOR_SETTING_KEYS.includes(id)) {
      const sanitizeColor = globalThis.UnipaExt?.themeUtils?.sanitizeHexColor || ((v, f) => String(v || f).toLowerCase());
      return sanitizeColor(curVal, defVal) !== sanitizeColor(defVal, defVal);
    }
    return String(curVal ?? "") !== String(defVal ?? "");
  }

  function syncModifiedFilterUi(settings = latestSettings) {
    const modifiedIds = new Set();
    document.querySelectorAll("main label.toggle-row, main label.field-row").forEach((row) => {
      let rowModified = false;
      row.querySelectorAll("input[id], select[id]").forEach((ctrl) => {
        if (isSettingModified(ctrl.id, settings)) {
          modifiedIds.add(ctrl.id);
          rowModified = true;
        }
      });
      const labelTarget = row.querySelector("strong") || row.querySelector(":scope > span");
      if (!labelTarget) return;
      const existing = labelTarget.querySelector(".modified-badge");
      if (rowModified && !existing) {
        const badge = document.createElement("span");
        badge.className = "modified-badge";
        badge.textContent = "変更済み";
        const anchor = labelTarget.querySelector("small, .setting-reason, .save-badge");
        if (anchor) labelTarget.insertBefore(badge, anchor);
        else labelTarget.append(badge);
      } else if (!rowModified && existing) {
        existing.remove();
      }
    });
    const btn = $("modifiedOnlyButton");
    if (btn) {
      btn.textContent = `変更済みのみ（${modifiedIds.size}）`;
      btn.setAttribute("aria-pressed", String(modifiedOnlyActive));
    }
    return modifiedIds;
  }

  function renderSettings(settings, lockedKeys) {
    latestSettings = { ...defaults, ...(settings || {}) };
    settingIds.forEach((id) => {
      const input = $(id);
      if (!input) return;
      if (document.activeElement === input) return;
      if (typeof settings[id] === "boolean") {
        input.checked = isInvertedControl(input) ? !settings[id] : settings[id];
      } else if (settings[id] !== undefined) {
        input.value = settings[id];
      }
    });
    applyControlStates(settings, lockedKeys);
    syncSidebarFontLabel();
    syncCustomBgLabels();
    syncCustomThemeUi(settings);
    updateSummaryCounts();
    const modifiedIds = syncModifiedFilterUi(latestSettings);
    const searchQuery = $("settingsSearchInput")?.value || "";
    if (modifiedOnlyActive || String(searchQuery).trim()) {
      filterSettings(searchQuery, { modifiedIds });
    }
  }

  async function notifySettingsChanged({ forceTabRefresh = false } = {}) {
    await syncActionIcon();
    await globalThis.UnipaExt?.storage?.sendMessage?.({ type: "UNIPA_SETTINGS_CHANGED" });
    if (!forceTabRefresh || !chrome.tabs?.query) return;
    try {
      const tabs = await chrome.tabs.query({ url: "*://ksmapy.kokugakuin.ac.jp/*" });
      await Promise.allSettled(tabs.filter((tab) => tab.id != null).map((tab) => chrome.tabs.sendMessage(tab.id, { type: "SETTINGS_UPDATED" })));
    } catch (_error) {}
  }

  async function syncActionIcon() {
    try {
      const result = await chrome.storage.local.get(SETTINGS_KEY);
      const settings = { ...defaults, ...(result[SETTINGS_KEY] || {}) };
      const enabled = settings.extensionEnabled !== false;
      const size = (n) => `/icons/${enabled ? "active" : "inactive"}/icon-${n}.png`;
      await chrome.action.setIcon({ path: { 16: size(16), 32: size(32), 48: size(48), 128: size(128) } });
      await chrome.action.setTitle({ title: enabled ? "k-smappyon（ON）" : "k-smappyon（OFF）" });
    } catch (_error) {}
  }

  function updateUndoButton() {
    const btn = $("undoSettingsButton");
    if (btn) btn.hidden = !undoSnapshot;
  }

  async function saveSettings() {
    clearTimeout(saveTimer);
    try {
      const result = await chrome.storage.local.get(SETTINGS_KEY);
      const stored = result[SETTINGS_KEY] || {};
      const previousFull = { ...defaults, ...stored };
      const lockVisible = readControl("lockOfficialSettings") !== false;
      const plan = globalThis.UnipaExt?.utils?.computeSmartSettings?.({
        stored, defaults, lockVisible
      }) || { next: { ...defaults, ...stored }, lockedKeys: [] };
      const current = plan.next;
      const lockedIds = new Set(plan.lockedKeys || []);
      settingIds.forEach((id) => {
        if (lockedIds.has(id)) return;
        current[id] = readControl(id);
      });
      Object.assign(current, MIGRATION_FLAGS);
      const sanitizeColor = globalThis.UnipaExt?.themeUtils?.sanitizeHexColor || ((v, f) => v || f);
      COLOR_SETTING_KEYS.forEach((key) => {
        current[key] = sanitizeColor(current[key], defaults[key]);
      });
      current.customThemePreset = current.customBgAutoThemeEnabled === true && current.customThemeEnabled === true
        ? "auto-bg"
        : resolveMatchingPresetId(current);
      current.customBgOverlayOpacity = Math.round(clampNumber(current.customBgOverlayOpacity, 0, 85, defaults.customBgOverlayOpacity));
      current.customBgBlur = Math.round(clampNumber(current.customBgBlur, 0, 12, defaults.customBgBlur));
      current.customBgPanelOpacity = Math.round(clampNumber(current.customBgPanelOpacity, 65, 100, defaults.customBgPanelOpacity));
      current.customBgPositionX = Math.round(clampNumber(current.customBgPositionX, -50, 150, defaults.customBgPositionX));
      current.customBgPositionY = Math.round(clampNumber(current.customBgPositionY, -50, 150, defaults.customBgPositionY));
      current.customBgScale = Math.round(clampNumber(current.customBgScale, 40, 250, defaults.customBgScale));
      current.autosaveInterval = clampNumber(current.autosaveInterval, 10, 600, defaults.autosaveInterval);
      current.cleanupDays = ALLOWED_CLEANUP_DAYS.has(Number(current.cleanupDays)) ? Number(current.cleanupDays) : defaults.cleanupDays;
      current.attendanceMinimumRate = clampNumber(current.attendanceMinimumRate, 1, 100, defaults.attendanceMinimumRate);
      current.defaultClassSessions = clampNumber(current.defaultClassSessions, 1, 40, defaults.defaultClassSessions);
      current.classProfileSidebarFontSize = Math.round(clampNumber(current.classProfileSidebarFontSize, 12, 22, defaults.classProfileSidebarFontSize));
      current.portalLessonColumns = globalThis.UnipaExt?.themeUtils?.clampLessonColumns?.(current.portalLessonColumns, defaults.portalLessonColumns)
        ?? Math.round(clampNumber(current.portalLessonColumns, 1, 10, defaults.portalLessonColumns));

      const changedIds = settingIds.filter((id) => current[id] !== previousFull[id]);
      if (changedIds.length > 0) undoSnapshot = previousFull;
      await commitSettings(current, { lockedKeys: plan.lockedKeys });
      if (current.extensionEnabled === false) {
        setMessage("k-smappyonをOFFにしました", "saved");
      } else if (changedIds.length === 1) {
        const label = getSettingLabelText(changedIds[0]);
        setMessage(label ? `「${label}」を保存しました` : "設定を保存しました", "saved");
      } else {
        setMessage("設定を保存しました", "saved");
      }
      showRowSavedBadges(changedIds);
    } catch (_error) {
      setMessage("設定の保存に失敗しました", "error");
    }
  }

  async function undoLastSettingsChange() {
    if (!undoSnapshot) return;
    clearTimeout(saveTimer);
    try {
      const target = sanitizeSettingsObject(undoSnapshot);
      const plan = globalThis.UnipaExt?.utils?.computeSmartSettings?.({ stored: target, defaults })
        || { next: target, lockedKeys: [] };
      undoSnapshot = null;
      await commitSettings(target, { lockedKeys: plan.lockedKeys, forceTabRefresh: true });
      setMessage("直前の変更を元に戻しました", "saved");
    } catch (_error) {
      setMessage("元に戻せませんでした", "error");
    }
  }

  function queueSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveSettings, 50);
  }

  async function loadSettings() {
    decorateSummaries();
    const result = await chrome.storage.local.get([SETTINGS_KEY, BG_IMAGE_KEY, LICENSE_KEY]);
    currentLicenseRecord = result[LICENSE_KEY] || null;
    const lic = globalThis.UnipaExt?.license;
    if (lic?.getFeatureAccess) {
      currentProAccess = lic.getFeatureAccess(currentLicenseRecord);
    }
    const stored = result[SETTINGS_KEY] || {};
    const plan = globalThis.UnipaExt?.utils?.computeSmartSettings?.({ stored, defaults })
      || { next: { ...defaults, ...stored }, lockedKeys: [] };
    const settings = plan.next;
    renderCustomBgPreview(typeof result[BG_IMAGE_KEY] === "string" ? result[BG_IMAGE_KEY] : "");
    settingIds.forEach((id) => {
      if (id === "customBgAutoThemeEnabled" || id === "themeMode") return;
      const input = $(id);
      if (!input) return;
      if (input.matches("input[type='number']")) {
        input.addEventListener("input", () => {
          if (String(input.value || "").trim() === "") return;
          queueSave();
        });
        const normalizeDisplay = () => {
          if (document.activeElement !== input && latestSettings[id] !== undefined) {
            input.value = String(latestSettings[id]);
          }
        };
        const normalizeOnCommit = () => {
          saveSettings().then(normalizeDisplay);
        };
        input.addEventListener("change", normalizeOnCommit);
        input.addEventListener("blur", () => {
          const raw = String(input.value || "").trim();
          if (raw !== "" && Number(raw) === Number(latestSettings[id])) {
            normalizeDisplay();
            return;
          }
          normalizeOnCommit();
        });
        return;
      }
      const eventName = input.matches("input[type='checkbox'], select") ? "change" : "input";
      input.addEventListener(eventName, queueSave);
    });
    renderSettings(settings, plan.lockedKeys);
    renderExtensionState(settings.extensionEnabled !== false);
    applyPopupTheme(settings);
    bindPopupSchemeListener();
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
    setMessage("バックアップを書き出しました。パスワードは含まれません。", "saved");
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
    setMessage("設定を書き出しました。パスワードは含まれません。", "saved");
  }

  function stripUnsafeKeys(obj) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return {};
    const out = {};
    Object.entries(obj).forEach(([k, v]) => {
      if (k === "__proto__" || k === "constructor" || k === "prototype") return;
      out[k] = v;
    });
    return out;
  }

  async function importSettings(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      if (file.size > MAX_IMPORT_BYTES) throw new Error("ファイルサイズが大きすぎます（上限 5 MB）。");
      const parsed = JSON.parse(await file.text());
      let source = null;
      if (parsed?.schema === "k-smappyon-settings" && parsed.settings && typeof parsed.settings === "object") {
        source = parsed.settings;
      } else if (parsed?.schema === "unipa-ui-helper-backup" && parsed.data && typeof parsed.data?.[SETTINGS_KEY] === "object") {
        source = parsed.data[SETTINGS_KEY];
      } else {
        throw new Error("設定ファイルの形式が正しくありません。");
      }
      const settings = sanitizeSettingsObject(stripUnsafeKeys(source));
      await chrome.storage.local.set({ [SETTINGS_KEY]: settings });
      await notifySettingsChanged({ forceTabRefresh: true });
      setMessage("設定を復元しました", "saved");
      setTimeout(() => location.reload(), 500);
    } catch (error) {
      setMessage(error?.message || "設定を復元できませんでした。", "error");
    }
  }

  async function importBackup(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      if (file.size > MAX_IMPORT_BYTES) throw new Error("ファイルサイズが大きすぎます（上限 5 MB）。");
      const parsed = JSON.parse(await file.text());
      if (parsed?.schema !== "unipa-ui-helper-backup" || !parsed.data || typeof parsed.data !== "object") throw new Error("バックアップ形式が正しくありません。");
      const allowed = Object.fromEntries(
        Object.entries(parsed.data)
          .filter(([key, value]) => {
            if (!BACKUP_KEYS.includes(key)) return false;
            if (key === BG_IMAGE_KEY) {
              return typeof value === "string" && Boolean(globalThis.UnipaExt?.themeUtils?.isValidBackgroundImageDataUrl?.(value));
            }
            return Boolean(value && typeof value === "object" && !Array.isArray(value));
          })
          .map(([key, value]) => [key, key === BG_IMAGE_KEY ? value : stripUnsafeKeys(value)])
      );
      if (!Object.keys(allowed).length) {
        throw new Error("復元できる有効なデータが含まれていません。");
      }
      if (allowed[SETTINGS_KEY]) {
        allowed[SETTINGS_KEY] = sanitizeSettingsObject(allowed[SETTINGS_KEY]);
      }
      await chrome.storage.local.set(allowed);
      await notifySettingsChanged({ forceTabRefresh: true });
      setMessage("バックアップを復元しました", "saved");
      setTimeout(() => location.reload(), 500);
    } catch (error) {
      setMessage(error?.message || "バックアップを復元できませんでした。", "error");
    }
  }

  function activatePopupTab(name, focus = false) {
    const tabs = Array.from(document.querySelectorAll("[data-popup-tab]"));
    const panels = Array.from(document.querySelectorAll("[data-popup-panel]"));
    const target = tabs.some((t) => t.dataset.popupTab === name) ? name : "today";
    tabs.forEach((tab) => {
      const active = tab.dataset.popupTab === target;
      tab.setAttribute("aria-selected", String(active));
      tab.tabIndex = active ? 0 : -1;
      if (active && focus) tab.focus();
    });
    panels.forEach((panel) => { panel.hidden = panel.dataset.popupPanel !== target; });
  }

  function resetSettingsFilter({ alwaysApply = false } = {}) {
    const search = $("settingsSearchInput");
    if (!alwaysApply && !search?.value && !modifiedOnlyActive) return;
    if (search) search.value = "";
    modifiedOnlyActive = false;
    filterSettings("");
  }

  function installPopupTabs() {
    const tabs = Array.from(document.querySelectorAll("[data-popup-tab]"));
    tabs.forEach((tab, index) => {
      tab.addEventListener("click", () => {
        resetSettingsFilter();
        activatePopupTab(tab.dataset.popupTab);
      });
      tab.addEventListener("keydown", (event) => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        resetSettingsFilter();
        let next = index;
        if (event.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
        if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
        if (event.key === "Home") next = 0;
        if (event.key === "End") next = tabs.length - 1;
        activatePopupTab(tabs[next].dataset.popupTab, true);
      });
    });
  }

  function filterSettings(rawQuery, { modifiedIds } = {}) {
    const query = String(rawQuery || "").normalize("NFKC").replace(/[\s　]+/g, " ").trim().toLowerCase();
    const panels = Array.from(document.querySelectorAll("[data-popup-panel]"));
    const countEl = $("settingsSearchCount");
    const emptyEl = $("settingsFilterEmpty");
    const emptyTextEl = $("settingsFilterEmptyText");
    const standalone = Array.from(document.querySelectorAll(".danger-section"));
    const dividers = Array.from(document.querySelectorAll(".group-divider"));
    const licensingOn = Boolean(globalThis.UnipaExt?.license?.isLicensingEnabled?.());
    const resolvedModifiedIds = modifiedIds || syncModifiedFilterUi(latestSettings);
    const activeFiltering = Boolean(query || modifiedOnlyActive);
    if (!activeFiltering) {
      standalone.forEach((el) => { el.hidden = false; });
      dividers.forEach((el) => { el.hidden = false; });
      document.querySelectorAll(".settings-section").forEach((sec) => {
        sec.hidden = !licensingOn && sec.id === "licenseSection";
        if (sec.dataset.searchPrevOpen !== undefined) {
          sec.open = sec.dataset.searchPrevOpen === "true";
          delete sec.dataset.searchPrevOpen;
        }
      });
      document.querySelectorAll(".toggle-row, .field-row, .nested-settings").forEach((row) => {
        row.hidden = false;
        row.classList.remove("is-filter-visible");
      });
      if (countEl) { countEl.hidden = true; countEl.textContent = ""; }
      if (emptyEl) emptyEl.hidden = true;
      const selected = document.querySelector("[data-popup-tab][aria-selected='true']")?.dataset?.popupTab || "today";
      activatePopupTab(selected);
      syncToggleDetailsButton();
      syncProFeatureUi();
      return;
    }

    document.querySelectorAll(".pro-inline-bar").forEach((bar) => { bar.hidden = true; });

    const terms = query.split(" ").filter(Boolean);
    dividers.forEach((el) => { el.hidden = true; });
    const matchText = (el) => {
      if (!terms.length) return true;
      const txt = String(el?.textContent || "").normalize("NFKC").toLowerCase();
      return terms.every((t) => txt.includes(t));
    };
    const matchRowModified = (row) => {
      if (!modifiedOnlyActive) return true;
      return Array.from(row.querySelectorAll("input[id], select[id]")).some((ctrl) => resolvedModifiedIds.has(ctrl.id));
    };
    let matches = 0;
    panels.forEach((panel) => {
      let panelHit = false;
      panel.querySelectorAll(":scope > .danger-section").forEach((node) => {
        const hit = !modifiedOnlyActive && matchText(node);
        node.hidden = !hit;
        if (hit) { panelHit = true; matches += 1; }
      });
      panel.querySelectorAll(":scope > details.settings-section").forEach((sec) => {
        if (!licensingOn && sec.id === "licenseSection") {
          sec.hidden = true;
          return;
        }
        if (sec.dataset.searchPrevOpen === undefined) sec.dataset.searchPrevOpen = String(sec.open);
        const rows = Array.from(sec.querySelectorAll("label.toggle-row, label.field-row"));
        let secHit = false;
        if (rows.length === 0) {
          secHit = !modifiedOnlyActive && matchText(sec);
          if (secHit) matches += 1;
        } else {
          rows.forEach((row) => {
            const hit = matchText(row) && matchRowModified(row);
            row.hidden = !hit;
            if (hit) { secHit = true; matches += 1; }
          });
          sec.querySelectorAll(".nested-settings").forEach((group) => {
            const hasVisible = Array.from(group.querySelectorAll("label.toggle-row, label.field-row")).some((row) => !row.hidden);
            group.hidden = !hasVisible;
            group.classList.toggle("is-filter-visible", hasVisible);
          });
        }
        sec.hidden = !secHit;
        if (secHit) { sec.open = true; panelHit = true; }
      });
      panel.hidden = !panelHit;
    });
    if (countEl) {
      countEl.hidden = false;
      countEl.textContent = `${matches}件`;
    }
    if (emptyEl) {
      emptyEl.hidden = matches > 0;
      if (emptyTextEl) {
        emptyTextEl.textContent = modifiedOnlyActive && !query
          ? "初期値から変更された設定はありません。"
          : "条件に一致する設定が見つかりませんでした。";
      }
    }
  }

  async function updateStorageUsage() {
    const el = $("storageUsageNote");
    if (!el || !chrome.storage?.local) return;
    try {
      let bytes = 0;
      if (typeof chrome.storage.local.getBytesInUse === "function") {
        bytes = await chrome.storage.local.getBytesInUse(null);
      } else {
        const all = await chrome.storage.local.get(null);
        bytes = new Blob([JSON.stringify(all || {})]).size;
      }
      const kb = (bytes / 1024).toFixed(1);
      const quotaMb = 10;
      const pct = Math.min(100, (bytes / (quotaMb * 1024 * 1024)) * 100).toFixed(1);
      el.textContent = `使用容量: 約 ${kb} KB / ${quotaMb} MB (${pct}%)`;
    } catch (_error) {
      el.textContent = "使用容量: 取得不可";
    }
  }

  async function clearData() {
    if (!confirm("収集した課題・アンケートなどのデータと履歴を削除しますか？\n（設定・非表示項目・背景画像は残ります。下書き・提出済み記録・科目対応表も削除されます。）")) return;
    try {
      const storage = globalThis.UnipaExt?.storage;
      const response = await storage?.sendMessage?.({ type: "UNIPA_CLEAR_LOCAL_DATA" });
      const ok = response?.ok ? true : await storage?.clearLocalData?.().catch(() => false);
      await notifySettingsChanged({ forceTabRefresh: true });
      await updateStorageUsage();
      setMessage(ok ? "収集データと履歴を削除しました。" : "削除できませんでした。", ok ? "saved" : "error");
    } catch (_error) {
      setMessage("削除できませんでした。", "error");
    }
  }

  async function resetSettingsOnly() {
    if (!confirm("非表示項目・履歴・下書き・背景画像は残し、設定値のみ初期化しますか？\n（直後なら「元に戻す」で取り消せます。）")) return;
    clearTimeout(saveTimer);
    try {
      const previousFull = sanitizeSettingsObject(latestSettings);
      const target = sanitizeSettingsObject({ ...defaults, extensionEnabled: true });
      const plan = globalThis.UnipaExt?.utils?.computeSmartSettings?.({ stored: target, defaults })
        || { next: target, lockedKeys: [] };
      undoSnapshot = previousFull;
      await commitSettings(target, { lockedKeys: plan.lockedKeys, forceTabRefresh: true });
      setMessage("設定値のみを初期状態に戻しました（「元に戻す」から取り消せます）。", "saved");
    } catch (_error) {
      setMessage("設定を初期化できませんでした。", "error");
    }
  }

  function syncCustomBgLabels() {
    const pairs = [
      ["customBgScale", "customBgScaleValue", "%"],
      ["customBgOverlayOpacity", "customBgOverlayOpacityValue", "%"],
      ["customBgBlur", "customBgBlurValue", "px"],
      ["customBgPanelOpacity", "customBgPanelOpacityValue", "%"],
      ["customBgPositionX", "customBgPositionXValue", "%"],
      ["customBgPositionY", "customBgPositionYValue", "%"]
    ];
    pairs.forEach(([inputId, labelId, unit]) => {
      const input = $(inputId);
      const label = $(labelId);
      if (input && label) label.textContent = `${input.value}${unit}`;
    });
    const wrap = $("customBgPreviewWrap");
    const previewImg = $("customBgPreviewImg");
    const overlayEl = $("customBgPreviewOverlay");
    const rawPosX = $("customBgPositionX")?.value ?? defaults.customBgPositionX ?? 50;
    const rawPosY = $("customBgPositionY")?.value ?? defaults.customBgPositionY ?? 50;
    const rawScale = $("customBgScale")?.value ?? defaults.customBgScale ?? 100;
    const rawBlur = Math.round(clampNumber($("customBgBlur")?.value ?? defaults.customBgBlur ?? 0, 0, 12, 0));
    const rawOverlay = Math.round(clampNumber($("customBgOverlayOpacity")?.value ?? defaults.customBgOverlayOpacity ?? 35, 0, 85, 35));
    const tf = globalThis.UnipaExt?.themeUtils?.computeBackgroundTransform?.({
      customBgPositionX: rawPosX,
      customBgPositionY: rawPosY,
      customBgScale: rawScale
    }) || {
      needsFill: Number(rawPosX) !== 50 || Number(rawPosY) !== 50 || Number(rawScale) < 100,
      transform: `translate3d(${Number(rawPosX) - 50}%, ${Number(rawPosY) - 50}%, 0) scale(${(Number(rawScale) / 100).toFixed(3)})`
    };
    if (wrap) {
      if (hasStoredBgImage && tf.needsFill) wrap.dataset.needsFill = "true";
      else delete wrap.dataset.needsFill;
    }
    if (previewImg) {
      previewImg.style.transform = tf.transform;
      previewImg.style.filter = rawBlur > 0 ? `blur(${Math.min(8, rawBlur)}px)` : "";
    }
    if (overlayEl) {
      overlayEl.style.background = `rgba(0, 0, 0, ${(rawOverlay / 100).toFixed(2)})`;
    }
  }

  function syncCustomThemeUi(settings) {
    COLOR_SETTING_KEYS.forEach((key) => {
      const input = $(key);
      const code = $(`${key}Value`);
      const value = input?.value || settings?.[key] || defaults[key] || "";
      if (code && value) code.textContent = String(value).toUpperCase();
    });
    const matchedPreset = resolveMatchingPresetId(settings || latestSettings);
    const active = settings?.customThemeEnabled === true;
    document.querySelectorAll("#customThemePresetList .theme-preset-chip").forEach((chip) => {
      const selected = active && chip.dataset.themePreset === matchedPreset;
      chip.classList.toggle("is-selected", selected);
      chip.setAttribute("aria-pressed", String(selected));
    });
  }

  function renderCustomThemePresets() {
    const host = $("customThemePresetList");
    if (!host || host.childElementCount > 0) return;
    CUSTOM_THEME_PRESETS.forEach((preset) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "theme-preset-chip";
      btn.dataset.themePreset = preset.id;
      btn.setAttribute("aria-pressed", "false");
      const swatch = document.createElement("span");
      swatch.className = "theme-preset-swatch";
      swatch.setAttribute("aria-hidden", "true");
      [preset.bg, preset.surface, preset.accent].forEach((color) => {
        const dot = document.createElement("i");
        dot.style.backgroundColor = color;
        swatch.append(dot);
      });
      const label = document.createElement("span");
      label.textContent = preset.label;
      btn.append(swatch, label);
      btn.addEventListener("click", () => {
        if ($("customBgAutoThemeEnabled")) $("customBgAutoThemeEnabled").checked = false;
        if ($("customThemeEnabled")) $("customThemeEnabled").checked = true;
        if ($("customThemeBg")) $("customThemeBg").value = preset.bg;
        if ($("customThemeSurface")) $("customThemeSurface").value = preset.surface;
        if ($("customThemeText")) $("customThemeText").value = preset.text;
        if ($("customThemeAccent")) $("customThemeAccent").value = preset.accent;
        syncCustomThemeUi({
          customThemeEnabled: true,
          customThemeBg: preset.bg,
          customThemeSurface: preset.surface,
          customThemeText: preset.text,
          customThemeAccent: preset.accent
        });
        if (!currentProAccess?.customTheme) startPopupThemePreview(["customTheme"]);
        saveSettings();
      });
      host.append(btn);
    });
  }

  function syncCustomBgSummaryNote(settings = latestSettings) {
    const note = $("customBgSummaryNote");
    if (!note) return;
    note.textContent = hasStoredBgImage && settings?.customBgEnabled !== true
      ? "画像保存済み（ONで表示）"
      : "端末内の画像を背景に設定";
  }

  function renderCustomBgPreview(dataUrl) {
    const valid = Boolean(globalThis.UnipaExt?.themeUtils?.isValidBackgroundImageDataUrl?.(dataUrl));
    hasStoredBgImage = valid;
    storedBgImageDataUrl = valid ? dataUrl : "";
    const wrap = $("customBgPreviewWrap");
    const fillEl = $("customBgPreviewFill");
    const img = $("customBgPreviewImg");
    const hint = $("customBgPreviewHint");
    const overlayEl = $("customBgPreviewOverlay");
    const placeholder = $("customBgPlaceholder");
    const meta = $("customBgMeta");
    const clearBtn = $("customBgClearButton");
    const disableTools = !valid || latestSettings?.extensionEnabled === false;
    if (wrap) wrap.classList.toggle("is-empty", !valid);
    if (fillEl) {
      fillEl.style.backgroundImage = valid ? `url("${dataUrl}")` : "";
    }
    if (img) {
      img.hidden = !valid;
      if (valid) img.src = dataUrl;
      else img.removeAttribute("src");
    }
    if (hint) hint.hidden = !valid;
    if (overlayEl) overlayEl.hidden = !valid;
    if (placeholder) placeholder.hidden = valid;
    if (meta) {
      if (valid) {
        const approxKb = Math.max(1, Math.round((dataUrl.length * 0.75) / 1024));
        meta.textContent = `設定済み（約 ${approxKb} KB）`;
      } else {
        meta.textContent = "画像が設定されていません";
      }
    }
    if (clearBtn) clearBtn.disabled = disableTools;
    ["customBgZoomOutButton", "customBgZoomInButton", "customBgResetTransformButton"].forEach((id) => {
      const btn = $(id);
      if (btn) btn.disabled = disableTools;
    });
    syncCustomBgSummaryNote(latestSettings);
    syncCustomBgLabels();
  }

  function resolveActiveThemeModeForAuto() {
    const mode = String($("themeMode")?.value || latestSettings?.themeMode || "system");
    const prefersDark = Boolean(window.matchMedia?.("(prefers-color-scheme: dark)")?.matches);
    return globalThis.UnipaExt?.themeUtils?.resolveThemeMode?.(mode, prefersDark) || (prefersDark ? "dark" : "light");
  }

  async function applyAutoThemeFromBgImage(dataUrl, mode = resolveActiveThemeModeForAuto()) {
    const derived = await globalThis.UnipaExt?.themeUtils?.extractThemeFromDataUrl?.(dataUrl, mode);
    if (!derived) return false;
    if ($("customThemeEnabled")) $("customThemeEnabled").checked = true;
    if ($("customThemeBg")) $("customThemeBg").value = derived.bg;
    if ($("customThemeSurface")) $("customThemeSurface").value = derived.surface;
    if ($("customThemeText")) $("customThemeText").value = derived.text;
    if ($("customThemeAccent")) $("customThemeAccent").value = derived.accent;
    syncCustomThemeUi({
      customThemeEnabled: true,
      customThemeBg: derived.bg,
      customThemeSurface: derived.surface,
      customThemeText: derived.text,
      customThemeAccent: derived.accent
    });
    if (globalThis.UnipaExt?.license?.isLicensingEnabled?.() && !currentProAccess?.customTheme) {
      latestSettings.customThemeEnabled = true;
      latestSettings.customThemeBg = derived.bg;
      latestSettings.customThemeSurface = derived.surface;
      latestSettings.customThemeText = derived.text;
      latestSettings.customThemeAccent = derived.accent;
      startPopupThemePreview(["customTheme"]);
    }
    return true;
  }

  async function reextractAutoThemeForCurrentMode({ showMessage = true } = {}) {
    clearTimeout(saveTimer);
    let dataUrl = storedBgImageDataUrl;
    if (!dataUrl && chrome.storage?.local) {
      const bag = await chrome.storage.local.get(BG_IMAGE_KEY).catch(() => null);
      dataUrl = typeof bag?.[BG_IMAGE_KEY] === "string" ? bag[BG_IMAGE_KEY] : "";
    }
    if (!dataUrl) {
      await saveSettings();
      return false;
    }
    const mode = resolveActiveThemeModeForAuto();
    const applied = await applyAutoThemeFromBgImage(dataUrl, mode);
    await saveSettings();
    if (applied && showMessage) {
      setMessage(
        mode === "dark" ? "背景画像からダークモード準拠の配色を自動調整しました" : "背景画像からライトモード準拠の配色を自動調整しました",
        "saved"
      );
    }
    return applied;
  }

  async function handleAutoThemeToggle() {
    clearTimeout(saveTimer);
    const enabled = $("customBgAutoThemeEnabled")?.checked === true;
    if (!enabled) {
      await saveSettings();
      return;
    }
    try {
      let dataUrl = storedBgImageDataUrl;
      if (!dataUrl && chrome.storage?.local) {
        const bag = await chrome.storage.local.get(BG_IMAGE_KEY);
        dataUrl = typeof bag?.[BG_IMAGE_KEY] === "string" ? bag[BG_IMAGE_KEY] : "";
      }
      if (!dataUrl) {
        await saveSettings();
        setMessage("背景画像を選ぶと自動で配色が調整されます", "info");
        return;
      }
      await reextractAutoThemeForCurrentMode({ showMessage: true });
    } catch (_error) {
      setMessage("画像から配色を抽出できませんでした", "error");
    }
  }

  async function loadCustomBgImagePreview() {
    if (!chrome.storage?.local) {
      renderCustomBgPreview("");
      return;
    }
    try {
      const bag = await chrome.storage.local.get(BG_IMAGE_KEY);
      renderCustomBgPreview(typeof bag?.[BG_IMAGE_KEY] === "string" ? bag[BG_IMAGE_KEY] : "");
    } catch (_error) {
      renderCustomBgPreview("");
    }
  }

  async function handleBgImageSelected(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      setMessage("背景画像を最適化中…");
      const compress = globalThis.UnipaExt?.themeUtils?.compressImageFileToDataUrl;
      if (!compress) throw new Error("画像処理モジュールが読み込まれていません。");
      const dataUrl = await compress(file);
      await chrome.storage.local.set({ [BG_IMAGE_KEY]: dataUrl });
      renderCustomBgPreview(dataUrl);
      let needsSave = false;
      if ($("customBgEnabled") && !$("customBgEnabled").checked) {
        $("customBgEnabled").checked = true;
        needsSave = true;
      }
      let autoApplied = false;
      if ($("customBgAutoThemeEnabled")?.checked === true) {
        autoApplied = await applyAutoThemeFromBgImage(dataUrl);
        needsSave = true;
      }
      if (needsSave) {
        await saveSettings();
      } else {
        await notifySettingsChanged({ forceTabRefresh: true });
      }
      await updateStorageUsage();
      setMessage(autoApplied ? "背景画像を設定し、配色を自動調整しました" : "背景画像を設定しました", "saved");
    } catch (error) {
      setMessage(error?.message || "背景画像を設定できませんでした", "error");
    }
  }

  async function clearBgImage() {
    try {
      await chrome.storage.local.remove(BG_IMAGE_KEY);
      renderCustomBgPreview("");
      let needsSave = false;
      if ($("customBgEnabled") && $("customBgEnabled").checked) {
        $("customBgEnabled").checked = false;
        needsSave = true;
      }
      if ($("customBgAutoThemeEnabled") && $("customBgAutoThemeEnabled").checked) {
        $("customBgAutoThemeEnabled").checked = false;
        needsSave = true;
      }
      if (needsSave) {
        await saveSettings();
      } else {
        await notifySettingsChanged({ forceTabRefresh: true });
      }
      await updateStorageUsage();
      setMessage("背景画像を削除しました", "saved");
    } catch (_error) {
      setMessage("背景画像を削除できませんでした", "error");
    }
  }

  $("clearDataButton")?.addEventListener("click", clearData);
  $("resetSettingsButton")?.addEventListener("click", resetSettingsOnly);
  $("customBgSelectButton")?.addEventListener("click", () => $("customBgFileInput")?.click());
  $("customBgFileInput")?.addEventListener("change", handleBgImageSelected);
  $("customBgClearButton")?.addEventListener("click", clearBgImage);
  $("customBgAutoThemeEnabled")?.addEventListener("change", handleAutoThemeToggle);
  $("themeMode")?.addEventListener("change", () => {
    if ($("customBgAutoThemeEnabled")?.checked === true && $("customBgEnabled")?.checked === true) {
      reextractAutoThemeForCurrentMode({ showMessage: true }).catch(() => {});
      return;
    }
    queueSave();
  });
  $("customThemeEnabled")?.addEventListener("change", () => {
    if (!$("customThemeEnabled")?.checked) {
      if ($("customBgAutoThemeEnabled")) $("customBgAutoThemeEnabled").checked = false;
      stopPopupPreviewFeature("customTheme");
    } else if (globalThis.UnipaExt?.license?.isLicensingEnabled?.() && !currentProAccess?.customTheme) {
      startPopupThemePreview(["customTheme"]);
    }
  });
  $("customBgEnabled")?.addEventListener("change", () => {
    if (!$("customBgEnabled")?.checked) {
      if ($("customBgAutoThemeEnabled")) $("customBgAutoThemeEnabled").checked = false;
      stopPopupPreviewFeature("customBg");
    }
  });
  $("dashboardEnabled")?.addEventListener("change", () => {
    if (!$("dashboardEnabled")?.checked) {
      stopPopupPreviewFeature("dashboard");
    }
  });
  ["customBgScale", "customBgOverlayOpacity", "customBgBlur", "customBgPanelOpacity", "customBgPositionX", "customBgPositionY"].forEach((id) => {
    $(id)?.addEventListener("input", syncCustomBgLabels);
  });

  function updateBgTransformInputs({ posX, posY, scale }, { immediate = false } = {}) {
    if ($("customBgPositionX") && posX !== undefined) {
      $("customBgPositionX").value = String(Math.round(clampNumber(posX, -50, 150, 50)));
    }
    if ($("customBgPositionY") && posY !== undefined) {
      $("customBgPositionY").value = String(Math.round(clampNumber(posY, -50, 150, 50)));
    }
    if ($("customBgScale") && scale !== undefined) {
      $("customBgScale").value = String(Math.round(clampNumber(scale, 40, 250, 100)));
    }
    syncCustomBgLabels();
    if (immediate) saveSettings();
    else queueSave();
  }

  function bindBgPreviewStage() {
    const stage = $("customBgPreviewWrap");
    if (!stage) return;
    let dragState = null;
    stage.addEventListener("pointerdown", (event) => {
      if (!hasStoredBgImage || latestSettings?.extensionEnabled === false) return;
      if (event.button !== 0) return;
      event.preventDefault();
      stage.setPointerCapture?.(event.pointerId);
      stage.classList.add("is-dragging");
      dragState = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        basePosX: Number($("customBgPositionX")?.value ?? 50),
        basePosY: Number($("customBgPositionY")?.value ?? 50)
      };
    });
    stage.addEventListener("pointermove", (event) => {
      if (!dragState || event.pointerId !== dragState.pointerId) return;
      const rect = stage.getBoundingClientRect();
      const w = Math.max(40, rect.width || 300);
      const h = Math.max(40, rect.height || 126);
      const nextX = dragState.basePosX + ((event.clientX - dragState.startX) / w) * 100;
      const nextY = dragState.basePosY + ((event.clientY - dragState.startY) / h) * 100;
      updateBgTransformInputs({ posX: nextX, posY: nextY });
    });
    const endDrag = (event) => {
      if (!dragState || (event.pointerId !== undefined && event.pointerId !== dragState.pointerId)) return;
      stage.classList.remove("is-dragging");
      dragState = null;
    };
    stage.addEventListener("pointerup", endDrag);
    stage.addEventListener("pointercancel", endDrag);
    stage.addEventListener("wheel", (event) => {
      if (!hasStoredBgImage || latestSettings?.extensionEnabled === false) return;
      event.preventDefault();
      const curScale = Number($("customBgScale")?.value ?? 100);
      const delta = event.deltaY < 0 ? 10 : -10;
      updateBgTransformInputs({ scale: curScale + delta });
    }, { passive: false });
    stage.addEventListener("dblclick", () => {
      if (!hasStoredBgImage || latestSettings?.extensionEnabled === false) return;
      updateBgTransformInputs({ posX: 50, posY: 50, scale: 100 }, { immediate: true });
    });
    $("customBgZoomOutButton")?.addEventListener("click", () => {
      if (!hasStoredBgImage || latestSettings?.extensionEnabled === false) return;
      updateBgTransformInputs({ scale: Number($("customBgScale")?.value ?? 100) - 10 }, { immediate: true });
    });
    $("customBgZoomInButton")?.addEventListener("click", () => {
      if (!hasStoredBgImage || latestSettings?.extensionEnabled === false) return;
      updateBgTransformInputs({ scale: Number($("customBgScale")?.value ?? 100) + 10 }, { immediate: true });
    });
    $("customBgResetTransformButton")?.addEventListener("click", () => {
      if (!hasStoredBgImage || latestSettings?.extensionEnabled === false) return;
      updateBgTransformInputs({ posX: 50, posY: 50, scale: 100 }, { immediate: true });
    });
  }
  bindBgPreviewStage();
  COLOR_SETTING_KEYS.forEach((id) => {
    $(id)?.addEventListener("input", () => {
      if ($("customBgAutoThemeEnabled")) $("customBgAutoThemeEnabled").checked = false;
      latestSettings[id] = $(id)?.value;
      if ($("customThemeEnabled")) latestSettings.customThemeEnabled = $("customThemeEnabled").checked === true;
      if (globalThis.UnipaExt?.license?.isLicensingEnabled?.() && !currentProAccess?.customTheme && $("customThemeEnabled")?.checked) {
        startPopupThemePreview(["customTheme"]);
      }
      syncCustomThemeUi({
        customThemeEnabled: $("customThemeEnabled")?.checked === true,
        customThemeBg: $("customThemeBg")?.value,
        customThemeSurface: $("customThemeSurface")?.value,
        customThemeText: $("customThemeText")?.value,
        customThemeAccent: $("customThemeAccent")?.value
      });
    });
  });
  $("exportBackupButton")?.addEventListener("click", exportBackup);
  $("importBackupButton")?.addEventListener("click", () => $("backupFileInput")?.click());
  $("backupFileInput")?.addEventListener("change", importBackup);
  $("exportSettingsButton")?.addEventListener("click", exportSettings);
  $("importSettingsButton")?.addEventListener("click", () => $("settingsFileInput")?.click());
  $("settingsFileInput")?.addEventListener("change", importSettings);
  $("openFeaturesButton")?.addEventListener("click", openFeaturesPage);
  $("openUpdateInfoButton")?.addEventListener("click", openUpdateInfo);
  $("openFullSettingsButton")?.addEventListener("click", openFullSettings);
  $("openPopupButton")?.addEventListener("click", openPopupView);
  $("undoSettingsButton")?.addEventListener("click", undoLastSettingsChange);
  $("toggleDetailsButton")?.addEventListener("click", () => {
    const openNext = !areAllDetailsOpen();
    document.querySelectorAll("details.settings-section[data-detail-group='true']").forEach((sec) => {
      sec.open = openNext;
    });
    syncToggleDetailsButton();
  });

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
      if (area !== "local") return;
      if (changes[SETTINGS_KEY]) reapplySettingsFromStorage();
      if (changes[BG_IMAGE_KEY]) {
        loadCustomBgImagePreview();
        updateStorageUsage();
      }
      if (changes[LICENSE_KEY]) {
        refreshLicenseUi();
      }
    });
  }
  if (chrome.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((message) => {
      const msgTypes = globalThis.UnipaExt?.constants?.messages || {};
      if (message?.type === msgTypes.settingsChanged) reapplySettingsFromStorage();
      if (message?.type === (msgTypes.proPreviewStopped || "UNIPA_PRO_PREVIEW_STOPPED")) {
        stopPopupThemePreview({ silent: true });
      }
      return false;
    });
  }
  function syncSidebarFontLabel() {
    const input = $("classProfileSidebarFontSize");
    const label = $("classProfileSidebarFontSizeValue");
    if (input && label) label.textContent = `${input.value}px`;
  }
  $("classProfileSidebarFontSize")?.addEventListener("input", syncSidebarFontLabel);
  $("settingsSearchInput")?.addEventListener("input", (event) => filterSettings(event.target.value));
  document.addEventListener("keydown", (event) => {
    const active = document.activeElement;
    const searchInput = $("settingsSearchInput");
    if (event.key === "/" && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const inEditable = active?.matches?.("input, textarea, select, [contenteditable='true']");
      if (!inEditable && searchInput) {
        event.preventDefault();
        searchInput.focus();
        searchInput.select?.();
      }
      return;
    }
    if (event.key === "Escape") {
      if (active === searchInput && searchInput.value !== "") {
        event.preventDefault();
        event.stopPropagation();
        resetSettingsFilter();
        return;
      }
      if (document.documentElement.dataset.embedded === "true") {
        event.preventDefault();
        window.parent.postMessage({ type: "UNIPA_CLOSE_SETTINGS_OVERLAY" }, "*");
      }
    }
  });
  $("modifiedOnlyButton")?.addEventListener("click", () => {
    modifiedOnlyActive = !modifiedOnlyActive;
    filterSettings($("settingsSearchInput")?.value || "");
  });
  $("clearSettingsFilterButton")?.addEventListener("click", () => {
    resetSettingsFilter({ alwaysApply: true });
  });
  document.querySelectorAll("details.settings-section[data-detail-group='true']").forEach((sec) => {
    sec.addEventListener("toggle", syncToggleDetailsButton);
  });
  window.matchMedia?.("(min-width: 860px)")?.addEventListener?.("change", initializeViewMode);
  installPopupTabs();
  activatePopupTab("today");
  initializeViewMode();
  renderCustomThemePresets();
  function syncProFeatureUi() {
    const licensingOn = Boolean(globalThis.UnipaExt?.license?.isLicensingEnabled?.());
    const extDisabled = latestSettings?.extensionEnabled === false;
    const isFiltering = Boolean(String($("settingsSearchInput")?.value || "").trim()) || modifiedOnlyActive;
    const quickBar = $("quickLicenseBar");
    const sectionEl = $("licenseSection");
    if (quickBar) quickBar.hidden = !licensingOn || Boolean(currentProAccess?.proActive);
    if (sectionEl && !licensingOn) sectionEl.hidden = true;
    document.querySelectorAll(".pro-inline-bar[data-pro-feature]").forEach((bar) => {
      const feature = bar.dataset.proFeature;
      const unlocked = !licensingOn || Boolean(currentProAccess?.[feature]);
      bar.hidden = unlocked || isFiltering;
    });
    document.querySelectorAll(".pro-pill[data-pro-badge]").forEach((pill) => {
      const feature = pill.dataset.proBadge;
      if (!licensingOn) {
        pill.hidden = true;
        return;
      }
      pill.hidden = false;
      const unlocked = Boolean(currentProAccess?.[feature]);
      pill.classList.toggle("is-unlocked", unlocked);
      pill.textContent = unlocked ? "Pro ✓" : "Pro";
    });
    document.querySelectorAll("[data-pro-preview]").forEach((btn) => {
      const feature = btn.dataset.proPreview;
      const previewing = popupPreview.features.has(feature);
      btn.disabled = extDisabled || !licensingOn;
      btn.textContent = previewing ? "プレビュー中" : "プレビュー（30秒）";
    });
    document.querySelectorAll("[data-pro-preview-stop]").forEach((btn) => {
      const feature = btn.dataset.proPreviewStop;
      btn.hidden = extDisabled || !licensingOn || !popupPreview.features.has(feature);
    });
  }

  async function triggerProPreview(featureKey, { durationMs } = {}) {
    if (latestSettings?.extensionEnabled === false) return;
    if (!globalThis.UnipaExt?.license?.isLicensingEnabled?.()) return;
    if (featureKey === "customBg" && !hasStoredBgImage) {
      setMessage("先に背景画像を選んでからプレビューを押してください", "info");
      return;
    }
    if (saveTimer) {
      await saveSettings();
    }
    const features = featureKey === "customBg" && $("customBgAutoThemeEnabled")?.checked === true
      ? ["customBg", "customTheme"]
      : [featureKey];
    const hasCustomTheme = features.includes("customTheme");
    startPopupThemePreview(features, { durationMs });
    try {
      const tabs = await chrome.tabs.query({ url: "*://ksmapy.kokugakuin.ac.jp/*" });
      const targetTabs = tabs.filter((tab) => tab.id != null);
      if (!targetTabs.length) {
        if (!hasCustomTheme) stopPopupThemePreview({ silent: true });
        setMessage(
          hasCustomTheme
            ? "設定画面を30秒プレビュー中です（K-SMAPYⅡ タブを開くと実画面でも確認できます）"
            : "K-SMAPYⅡ の画面を開いた状態でプレビューを押してください",
          "info"
        );
        return;
      }
      const msgType = globalThis.UnipaExt?.constants?.messages?.proPreview || "UNIPA_PRO_PREVIEW";
      const results = await Promise.allSettled(
        targetTabs.map((tab) => chrome.tabs.sendMessage(tab.id, { type: msgType, features, durationMs }))
      );
      const okResponses = results
        .filter((r) => r.status === "fulfilled" && r.value?.ok)
        .map((r) => r.value);
      if (!okResponses.length) {
        if (!hasCustomTheme) stopPopupThemePreview({ silent: true });
        setMessage("K-SMAPYⅡ タブと通信できませんでした。ページを再読み込みしてお試しください", "error");
        return;
      }
      if (featureKey === "dashboard") {
        const hasPortal = okResponses.some((r) => r.route === "portal");
        setMessage(
          hasPortal
            ? "K-SMAPYⅡ で学習ダッシュボードの30秒プレビューを開始しました"
            : "30秒プレビューを有効にしました（K-SMAPYⅡ のホーム画面で確認できます）",
          "saved"
        );
      } else {
        setMessage("K-SMAPYⅡ で30秒プレビューを開始しました（常時適用は Pro 認証で解放）", "saved");
      }
    } catch (_error) {
      if (!hasCustomTheme) stopPopupThemePreview({ silent: true });
      setMessage("プレビューを開始できませんでした", "error");
    }
  }

  async function refreshLicenseUi() {
    const sectionEl = $("licenseSection");
    const quickBar = $("quickLicenseBar");
    const statusEl = $("licenseStatusText");
    const deactivateBtn = $("deactivateLicenseButton");
    const noteEl = $("licenseProviderNote");
    const buyLink = $("quickLicensePurchaseLink");
    const lic = globalThis.UnipaExt?.license;
    if (!lic?.isLicensingEnabled?.()) {
      currentLicenseRecord = null;
      currentProAccess = { licensingEnabled: false, proActive: true, customTheme: true, customBg: true, dashboard: true };
      if (quickBar) quickBar.hidden = true;
      if (sectionEl) sectionEl.hidden = true;
      if (buyLink) {
        buyLink.hidden = true;
        buyLink.removeAttribute("href");
      }
      if (deactivateBtn) deactivateBtn.hidden = true;
      applyPopupTheme(latestSettings);
      syncProFeatureUi();
      return;
    }
    if (!statusEl) return;
    try {
      const msgTypes = globalThis.UnipaExt?.constants?.messages || {};
      const res = await globalThis.UnipaExt?.storage?.sendMessage?.({ type: msgTypes.licenseStatus || "UNIPA_LICENSE_STATUS" });
      const rawBag = await chrome.storage.local.get(LICENSE_KEY).catch(() => ({}));
      currentLicenseRecord = rawBag?.[LICENSE_KEY] || null;
      const active = Boolean(lic?.isProActive ? lic.isProActive(currentLicenseRecord) : res?.active);
      const isLegacyAuto = Boolean(
        lic?.isLegacyAutoRecord?.(currentLicenseRecord)
        || res?.record?.autoGranted
        || res?.record?.provider === lic?.LEGACY_AUTO_PROVIDER
      );
      currentProAccess = lic?.getFeatureAccess
        ? lic.getFeatureAccess(currentLicenseRecord)
        : { licensingEnabled: true, proActive: active, customTheme: active, customBg: active, dashboard: active };
      if (active && (popupPreview.active || popupPreview.features.size > 0)) {
        await stopPopupThemePreview({ silent: true });
      } else {
        applyPopupTheme(latestSettings);
      }
      if (quickBar) quickBar.hidden = active;
      if (sectionEl) sectionEl.hidden = false;
      const masked = res?.record?.keyMasked || currentLicenseRecord?.keyMasked || "";
      const plan = res?.record?.plan || currentLicenseRecord?.plan || "Pro";
      statusEl.classList.toggle("is-active", active);
      if (active && isLegacyAuto) {
        statusEl.textContent = "認証済み（Pro・既存ユーザー特典）";
      } else if (active) {
        statusEl.textContent = `認証済み（${plan} / ${masked || "有効"}）`;
      } else {
        statusEl.textContent = "未認証（無料プラン：Pro 機能は 30 秒プレビューを利用できます）";
      }
      if (deactivateBtn) deactivateBtn.hidden = !active || isLegacyAuto;
      if (buyLink) {
        const purchaseUrl = String(res?.purchaseUrl || lic?.DEFAULT_CONFIG?.purchaseUrl || "").trim();
        const showBuy = !active && /^https:\/\/[^\s]+$/i.test(purchaseUrl);
        buyLink.hidden = !showBuy;
        if (showBuy) buyLink.href = purchaseUrl;
        else buyLink.removeAttribute("href");
      }
      if (noteEl && active && isLegacyAuto) {
        noteEl.textContent = "既存ユーザーとして Pro 機能が自動認証されています（キー入力不要）。";
      } else if (noteEl && res?.provider === "lemonsqueezy") {
        noteEl.textContent = "Lemon Squeezy のキーを上部の「Pro 認証」欄に入力すると常時適用されます。";
      } else if (noteEl && res?.provider === "booth_worker") {
        noteEl.textContent = "BOOTH のシリアルキーを上部の「Pro 認証」欄に入力すると常時適用されます。";
      } else if (noteEl) {
        noteEl.textContent = "Pro 対象：カスタムカラー・背景画像・学習ダッシュボード（30 秒プレビュー対応）。";
      }
      syncProFeatureUi();
    } catch (_error) {
      currentLicenseRecord = null;
      currentProAccess = { licensingEnabled: true, proActive: false, customTheme: false, customBg: false, dashboard: false };
      if (quickBar) quickBar.hidden = false;
      if (deactivateBtn) deactivateBtn.hidden = true;
      statusEl.classList.remove("is-active");
      applyPopupTheme(latestSettings);
      statusEl.textContent = "未認証（無料プラン：Pro 機能は 30 秒プレビューを利用できます）";
      syncProFeatureUi();
    }
  }

  async function handleVerifyLicense() {
    if (!globalThis.UnipaExt?.license?.isLicensingEnabled?.()) return;
    const input = $("licenseKeyInput");
    const rawKey = String(input?.value || "").trim();
    if (!rawKey) {
      setMessage("ライセンスキーを入力してください", "error");
      return;
    }
    const verifyBtn = $("verifyLicenseButton");
    if (verifyBtn) verifyBtn.disabled = true;
    try {
      setMessage("ライセンスキーを確認中…");
      const msgTypes = globalThis.UnipaExt?.constants?.messages || {};
      const res = await globalThis.UnipaExt?.storage?.sendMessage?.({
        type: msgTypes.licenseVerify || "UNIPA_LICENSE_VERIFY",
        key: rawKey
      }, { timeoutMs: 15000 });
      if (res?.ok) {
        if (input) input.value = "";
        await refreshLicenseUi();
        setMessage(res.message || "ライセンスを認証しました", "saved");
      } else {
        setMessage(res?.message || "ライセンス認証に失敗しました", res?.unconfigured ? "info" : "error");
      }
    } catch (_error) {
      setMessage("ライセンス確認に失敗しました", "error");
    } finally {
      if (verifyBtn) verifyBtn.disabled = false;
    }
  }

  async function handleDeactivateLicense() {
    if (!globalThis.UnipaExt?.license?.isLicensingEnabled?.()) return;
    if (!confirm("このブラウザの認証を解除しますか？\n解除すると Pro 機能はプレビューのみに戻ります。")) return;
    try {
      const msgTypes = globalThis.UnipaExt?.constants?.messages || {};
      const res = await globalThis.UnipaExt?.storage?.sendMessage?.({
        type: msgTypes.licenseDeactivate || "UNIPA_LICENSE_DEACTIVATE"
      }, { timeoutMs: 15000 });
      if (!res?.ok) throw new Error(res?.message || "deactivate-failed");
      await refreshLicenseUi();
      setMessage("ライセンス認証を解除しました。", "saved");
    } catch (_error) {
      setMessage("ライセンス解除に失敗しました。", "error");
    }
  }

  $("verifyLicenseButton")?.addEventListener("click", handleVerifyLicense);
  $("licenseKeyInput")?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      handleVerifyLicense();
    }
  });
  $("deactivateLicenseButton")?.addEventListener("click", handleDeactivateLicense);
  document.querySelectorAll("[data-pro-preview]").forEach((btn) => {
    btn.addEventListener("click", () => triggerProPreview(btn.dataset.proPreview));
  });
  document.querySelectorAll("[data-pro-preview-stop]").forEach((btn) => {
    btn.addEventListener("click", () => stopPopupThemePreview({ syncPage: true }));
  });

  loadSettings().then(() => {
    syncActionIcon();
    updateStorageUsage();
    refreshLicenseUi();
  });
})();
