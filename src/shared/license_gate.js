(function () {
  "use strict";

  // document_start 用の軽量ライセンスゲート（リモート課金通信ロジックは src/shared/license.js に分離）。
  const namespace = globalThis.UnipaExt || {};

  const PRO_FEATURE_IDS = Object.freeze({
    customTheme: "custom_theme",
    customBg: "custom_bg",
    dashboard: "dashboard"
  });

  const PRO_PREVIEW_DURATION_MS = 30 * 1000;
  const LEGACY_AUTO_PROVIDER = "legacy_auto";
  const DEFAULT_LEGACY_CUTOFF_AT = "2026-12-08T01:30:00+09:00";

  const DEFAULT_CONFIG = Object.freeze({
    provider: "none", // "none" | "unconfigured" | "lemonsqueezy" | "booth_worker"
    lemonSqueezyStoreId: "",
    boothVerifyEndpoint: "",
    purchaseUrl: "",
    proFeatures: Object.freeze([]),
    cacheGraceMs: 7 * 24 * 60 * 60 * 1000,
    legacyCutoffAt: DEFAULT_LEGACY_CUTOFF_AT
  });

  function isLicensingEnabled(config = DEFAULT_CONFIG) {
    const provider = String(config?.provider || "none");
    const gated = Array.isArray(config?.proFeatures) ? config.proFeatures : DEFAULT_CONFIG.proFeatures;
    return provider !== "none" && gated.length > 0;
  }

  function isLegacyAutoRecord(record) {
    return Boolean(
      record
      && typeof record === "object"
      && record.status === "active"
      && record.provider === LEGACY_AUTO_PROVIDER
      && record.autoGranted === true
    );
  }

  function isProActive(record, now = Date.now(), config = DEFAULT_CONFIG) {
    if (!isLicensingEnabled(config)) return true;
    if (!record || record.status !== "active") return false;
    if (record.expiresAt) {
      const exp = Date.parse(record.expiresAt);
      if (Number.isFinite(exp) && now > exp) return false;
    }
    if (isLegacyAutoRecord(record)) return true;
    const verifiedAt = Date.parse(record.verifiedAt || "");
    if (!Number.isFinite(verifiedAt)) return false;
    const grace = Number(config?.cacheGraceMs) || DEFAULT_CONFIG.cacheGraceMs;
    return now - verifiedAt <= grace;
  }

  function isFeatureUnlocked(featureId, record, now = Date.now(), config = DEFAULT_CONFIG) {
    if (!isLicensingEnabled(config)) return true;
    const gated = Array.isArray(config?.proFeatures) ? config.proFeatures : DEFAULT_CONFIG.proFeatures;
    if (!gated.includes(featureId)) return true;
    return isProActive(record, now, config);
  }

  function getFeatureAccess(record, now = Date.now(), config = DEFAULT_CONFIG) {
    return {
      licensingEnabled: isLicensingEnabled(config),
      proActive: isProActive(record, now, config),
      customTheme: isFeatureUnlocked(PRO_FEATURE_IDS.customTheme, record, now, config),
      customBg: isFeatureUnlocked(PRO_FEATURE_IDS.customBg, record, now, config),
      dashboard: isFeatureUnlocked(PRO_FEATURE_IDS.dashboard, record, now, config)
    };
  }

  function applyFeatureGate(settings, record, preview = {}, now = Date.now(), config = DEFAULT_CONFIG) {
    const base = { ...(settings || {}) };
    const access = getFeatureAccess(record, now, config);
    if (!access.licensingEnabled) {
      return {
        settings: base,
        access,
        previewing: {
          customTheme: false,
          customBg: false,
          dashboard: false
        }
      };
    }
    const previewTheme = !access.customTheme && Boolean(preview?.customTheme);
    const previewBg = !access.customBg && Boolean(preview?.customBg);
    const previewDashboard = !access.dashboard && Boolean(preview?.dashboard);
    if (!access.customTheme && !previewTheme) {
      base.customThemeEnabled = false;
      base.customBgAutoThemeEnabled = false;
    } else if (previewTheme) {
      base.customThemeEnabled = true;
    }
    if (!access.customBg && !previewBg) {
      base.customBgEnabled = false;
      base.customBgAutoThemeEnabled = false;
    } else if (previewBg) {
      base.customBgEnabled = true;
    }
    if (!access.dashboard && !previewDashboard) {
      base.dashboardEnabled = false;
    } else if (previewDashboard) {
      base.dashboardEnabled = true;
    }
    return {
      settings: base,
      access,
      previewing: {
        customTheme: previewTheme,
        customBg: previewBg,
        dashboard: previewDashboard
      }
    };
  }

  namespace.license = {
    PRO_FEATURE_IDS,
    PRO_PREVIEW_DURATION_MS,
    LEGACY_AUTO_PROVIDER,
    DEFAULT_LEGACY_CUTOFF_AT,
    DEFAULT_CONFIG,
    isLicensingEnabled,
    isLegacyAutoRecord,
    isProActive,
    isFeatureUnlocked,
    getFeatureAccess,
    applyFeatureGate
  };
  globalThis.UnipaExt = namespace;
})();
