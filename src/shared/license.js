(function () {
  "use strict";

  const namespace = globalThis.UnipaExt || {};

  // BOOTH + Cloudflare Workers で本番課金を有効化するときの切替例:
  //   provider: "booth_worker",
  //   boothVerifyEndpoint: "https://<your-worker>.workers.dev/verify",
  //   purchaseUrl: "https://<your-shop>.booth.pm/items/<id>",
  // manifest.json の host_permissions にも検証先ドメインを追記してください。
  // proFeatures に列挙された機能は未認証時はプレビューのみ利用可能（認証で常時適用・全操作を解放）。
  const PRO_FEATURE_IDS = Object.freeze({
    customTheme: "custom_theme",
    customBg: "custom_bg",
    dashboard: "dashboard"
  });

  const PRO_PREVIEW_DURATION_MS = 30 * 1000;

  const DEFAULT_CONFIG = Object.freeze({
    provider: "none", // "none" | "unconfigured" | "lemonsqueezy" | "booth_worker"
    lemonSqueezyStoreId: "",
    boothVerifyEndpoint: "",
    purchaseUrl: "",
    proFeatures: Object.freeze([]),
    cacheGraceMs: 7 * 24 * 60 * 60 * 1000
  });

  function isLicensingEnabled(config = DEFAULT_CONFIG) {
    const provider = String(config?.provider || "none");
    const gated = Array.isArray(config?.proFeatures) ? config.proFeatures : DEFAULT_CONFIG.proFeatures;
    return provider !== "none" && gated.length > 0;
  }

  const LEMONSQUEEZY_ACTIVATE_URL = "https://api.lemonsqueezy.com/v1/licenses/activate";
  const LEMONSQUEEZY_VALIDATE_URL = "https://api.lemonsqueezy.com/v1/licenses/validate";
  const LEMONSQUEEZY_DEACTIVATE_URL = "https://api.lemonsqueezy.com/v1/licenses/deactivate";

  const UUID_KEY_RE = /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/;
  const SERIAL_KEY_RE = /^[A-Z0-9][A-Z0-9-]{10,62}[A-Z0-9]$/;

  function normalizeLicenseKey(raw) {
    return String(raw || "")
      .normalize("NFKC")
      .replace(/[\s\u3000]+/g, "")
      .toUpperCase();
  }

  function isValidKeyFormat(raw) {
    const key = normalizeLicenseKey(raw);
    return UUID_KEY_RE.test(key) || SERIAL_KEY_RE.test(key);
  }

  function maskLicenseKey(raw) {
    const key = normalizeLicenseKey(raw);
    if (!key) return "";
    if (key.length <= 4) return "****";
    return `${"*".repeat(Math.min(12, key.length - 4))}-${key.slice(-4)}`;
  }

  function isProActive(record, now = Date.now(), config = DEFAULT_CONFIG) {
    if (!isLicensingEnabled(config)) return true;
    if (!record || record.status !== "active") return false;
    if (record.expiresAt) {
      const exp = Date.parse(record.expiresAt);
      if (Number.isFinite(exp) && now > exp) return false;
    }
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

  // 未認証時は Pro 機能（カスタムカラー・背景画像・学習ダッシュボード）の常時適用を抑止する。
  // プレビュー中フラグが立っている機能だけは一時的に描画を許可する。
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

  function sanitizePublicRecord(record) {
    if (!record || typeof record !== "object") {
      return { status: "inactive", keyMasked: "", plan: "", provider: "", verifiedAt: "", expiresAt: "" };
    }
    return {
      status: String(record.status || "inactive"),
      keyMasked: String(record.keyMasked || maskLicenseKey(record.key || "")),
      plan: String(record.plan || ""),
      provider: String(record.provider || ""),
      verifiedAt: String(record.verifiedAt || ""),
      expiresAt: String(record.expiresAt || "")
    };
  }

  async function verifyViaLemonSqueezy(key, { config, fetchImpl, instanceId, instanceName }) {
    const endpoint = instanceId ? LEMONSQUEEZY_VALIDATE_URL : LEMONSQUEEZY_ACTIVATE_URL;
    const body = new URLSearchParams({ license_key: key });
    if (instanceId) body.set("instance_id", instanceId);
    else body.set("instance_name", instanceName || "k-smappyon-chrome");

    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded"
      },
      body: body.toString()
    });
    const data = await response.json().catch(() => null);
    if (!data || typeof data !== "object") {
      return { ok: false, message: "認証サーバーから有効な応答を得られませんでした。" };
    }
    const expectedStore = String(config?.lemonSqueezyStoreId || "").trim();
    const actualStore = String(data?.meta?.store_id ?? "");
    if (expectedStore && actualStore !== expectedStore) {
      return { ok: false, message: "この拡張機能向けのライセンスキーではありません。" };
    }
    const valid = Boolean(data.activated || data.valid) && data?.license_key?.status !== "disabled" && data?.license_key?.status !== "expired";
    if (!valid) {
      return { ok: false, message: String(data.error || "ライセンスキーが無効または期限切れです。") };
    }
    return {
      ok: true,
      record: {
        status: "active",
        key,
        keyMasked: maskLicenseKey(key),
        provider: "lemonsqueezy",
        plan: String(data?.meta?.variant_name || data?.meta?.product_name || "Pro"),
        instanceId: String(data?.instance?.id || instanceId || ""),
        verifiedAt: new Date().toISOString(),
        expiresAt: data?.license_key?.expires_at ? String(data.license_key.expires_at) : ""
      }
    };
  }

  async function verifyViaBoothWorker(key, { config, fetchImpl, instanceId, instanceName }) {
    const endpoint = String(config?.boothVerifyEndpoint || "").trim();
    if (!/^https:\/\/[^\s]+$/i.test(endpoint)) {
      return { ok: false, message: "BOOTH 認証エンドポイント（HTTPS）が正しく設定されていません。" };
    }
    const payload = { key, instanceName: instanceName || "k-smappyon-chrome" };
    if (instanceId) payload.instanceId = instanceId;
    const fetchOptions = {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload)
    };
    if (typeof AbortSignal !== "undefined" && typeof AbortSignal?.timeout === "function") {
      fetchOptions.signal = AbortSignal.timeout(12000);
    }
    const response = await fetchImpl(endpoint, fetchOptions);
    const data = await response.json().catch(() => null);
    if (!response.ok || !data?.valid) {
      return { ok: false, message: String(data?.message || "ライセンスキーが確認できませんでした。") };
    }
    return {
      ok: true,
      record: {
        status: "active",
        key,
        keyMasked: maskLicenseKey(key),
        provider: "booth_worker",
        plan: String(data.plan || "Pro"),
        instanceId: String(data.instanceId || ""),
        verifiedAt: new Date().toISOString(),
        expiresAt: data.expiresAt ? String(data.expiresAt) : ""
      }
    };
  }

  async function verifyLicenseRemote(rawKey, options = {}) {
    const config = { ...DEFAULT_CONFIG, ...(options.config || {}) };
    const fetchImpl = options.fetchImpl || globalThis.fetch;
    if (config.provider === "none") {
      return {
        ok: true,
        disabled: true,
        message: "このビルドではライセンス認証は不要です（全機能が利用可能です）。"
      };
    }
    if (config.provider === "unconfigured") {
      return {
        ok: false,
        unconfigured: true,
        message: "ライセンス認証サーバーは現在未接続です（Pro 機能はプレビューのみご利用いただけます）。"
      };
    }
    const key = normalizeLicenseKey(rawKey);
    if (!isValidKeyFormat(key)) {
      return { ok: false, message: "ライセンスキーの形式が正しくありません。" };
    }
    if (typeof fetchImpl !== "function") {
      return { ok: false, message: "通信機能が利用できません。" };
    }
    try {
      if (config.provider === "lemonsqueezy") {
        return await verifyViaLemonSqueezy(key, { ...options, config, fetchImpl });
      }
      if (config.provider === "booth_worker") {
        return await verifyViaBoothWorker(key, { ...options, config, fetchImpl });
      }
      return { ok: false, message: "未対応のライセンスプロバイダ設定です。" };
    } catch (_error) {
      return { ok: false, networkError: true, message: "認証サーバーへ接続できませんでした。通信状態をご確認ください。" };
    }
  }

  function resolveBoothDeactivateUrl(config) {
    const explicit = String(config?.boothDeactivateEndpoint || "").trim();
    if (/^https:\/\/[^\s]+$/i.test(explicit)) return explicit;
    const verifyUrl = String(config?.boothVerifyEndpoint || "").trim();
    if (!/^https:\/\/[^\s]+$/i.test(verifyUrl)) return "";
    return verifyUrl.replace(/\/verify\/?$/i, "/deactivate");
  }

  async function deactivateLicenseRemote(record, options = {}) {
    const config = { ...DEFAULT_CONFIG, ...(options.config || {}) };
    const fetchImpl = options.fetchImpl || globalThis.fetch;
    if (config.provider === "lemonsqueezy" && record?.key && record?.instanceId && typeof fetchImpl === "function") {
      try {
        const body = new URLSearchParams({
          license_key: record.key,
          instance_id: record.instanceId
        });
        await fetchImpl(LEMONSQUEEZY_DEACTIVATE_URL, {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/x-www-form-urlencoded"
          },
          body: body.toString()
        });
      } catch (_error) {
        /* ネットワーク失敗時も端末側の解除は続行する */
      }
    } else if (config.provider === "booth_worker" && record?.key && record?.instanceId && typeof fetchImpl === "function") {
      const endpoint = resolveBoothDeactivateUrl(config);
      if (endpoint && endpoint !== String(config.boothVerifyEndpoint || "").trim()) {
        try {
          await fetchImpl(endpoint, {
            method: "POST",
            headers: {
              Accept: "application/json",
              "Content-Type": "application/json"
            },
            body: JSON.stringify({ key: record.key, instanceId: record.instanceId })
          });
        } catch (_error) {
          /* ネットワーク失敗時も端末側の解除は続行する */
        }
      }
    }
    return { ok: true };
  }

  namespace.license = {
    PRO_FEATURE_IDS,
    PRO_PREVIEW_DURATION_MS,
    DEFAULT_CONFIG,
    isLicensingEnabled,
    normalizeLicenseKey,
    isValidKeyFormat,
    maskLicenseKey,
    isProActive,
    isFeatureUnlocked,
    getFeatureAccess,
    applyFeatureGate,
    sanitizePublicRecord,
    verifyLicenseRemote,
    deactivateLicenseRemote
  };
  globalThis.UnipaExt = namespace;
})();
