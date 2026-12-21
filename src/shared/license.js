(function () {
  "use strict";

  const namespace = globalThis.UnipaExt || {};

  const gate = namespace.license;
  if (!gate || !gate.DEFAULT_CONFIG) {
    throw new Error("license_gate.js must be loaded before license.js");
  }

  // BOOTH + Cloudflare Workers で本番課金を有効化するときの切替設定は
  // src/shared/license_gate.js の DEFAULT_CONFIG が単一の真実ソース。
  const { LEGACY_AUTO_PROVIDER, DEFAULT_LEGACY_CUTOFF_AT } = gate;
  const LEGACY_MIN_VALID_EPOCH_MS = Date.parse("2020-01-01T00:00:00Z");
  const LEGACY_STORAGE_KEYS = Object.freeze([
    "ksmappyon.install.meta",
    "ksmappyon.install.spotlight",
    "ksmappyon.update.notice",
    "unipa.settings",
    "submittedCache",
    "unipa.autosave.entries",
    "unipa.hidden.portal-items",
    "unipa.questionnaire.course-map",
    "unipa.profile.course-state",
    "unipa.enrolled.courses",
    "unipa.deadline.entries",
    "unipa.questionnaire.entries",
    "unipa.test.entries",
    "unipa.lesson.bulletins",
    "unipa.custom.bg-image"
  ]);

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

  function sanitizePublicRecord(record) {
    if (!record || typeof record !== "object") {
      return {
        status: "inactive",
        keyMasked: "",
        plan: "",
        provider: "",
        verifiedAt: "",
        expiresAt: "",
        autoGranted: false,
        grantReason: ""
      };
    }
    return {
      status: String(record.status || "inactive"),
      keyMasked: String(record.keyMasked || maskLicenseKey(record.key || "")),
      plan: String(record.plan || ""),
      provider: String(record.provider || ""),
      verifiedAt: String(record.verifiedAt || ""),
      expiresAt: String(record.expiresAt || ""),
      autoGranted: Boolean(record.autoGranted),
      grantReason: String(record.grantReason || "")
    };
  }

  function parseValidLegacyTimestamp(value, now = Date.now()) {
    let ts = NaN;
    if (typeof value === "number") {
      ts = value;
    } else if (typeof value === "string" && value.trim()) {
      const raw = value.trim();
      ts = /^\d{10,15}$/.test(raw) ? Number(raw) : Date.parse(raw);
    }
    if (!Number.isFinite(ts)) return null;
    if (ts < LEGACY_MIN_VALID_EPOCH_MS || ts > now + 5 * 60 * 1000) return null;
    return ts;
  }

  function extractEarliestLegacyTimestamp(snapshot, now = Date.now()) {
    if (!snapshot || typeof snapshot !== "object") return null;
    const refNow = Number.isFinite(Number(now)) ? Number(now) : Date.now();
    const candidates = [
      snapshot["ksmappyon.install.spotlight"]?.installedAt,
      snapshot["ksmappyon.update.notice"]?.dismissedAt,
      snapshot["ksmappyon.update.notice"]?.recordedAt
    ];
    let earliest = null;
    for (const raw of candidates) {
      const ts = parseValidLegacyTimestamp(raw, refNow);
      if (ts !== null && (earliest === null || ts < earliest)) earliest = ts;
    }
    return earliest;
  }

  function hasNonEmptyCollection(val) {
    if (!val || typeof val !== "object") return false;
    if (Array.isArray(val)) return val.length > 0;
    return Object.keys(val).length > 0;
  }

  function hasLegacyStorageFootprint(snapshot) {
    if (!snapshot || typeof snapshot !== "object") return false;
    const settings = snapshot["unipa.settings"];
    if (settings && typeof settings === "object" && !Array.isArray(settings) && Object.keys(settings).length > 0) {
      return true;
    }
    const updateNotice = snapshot["ksmappyon.update.notice"];
    if (
      updateNotice
      && typeof updateNotice === "object"
      && (Boolean(updateNotice.version) || Boolean(updateNotice.dismissedAt) || Boolean(updateNotice.previousVersion))
    ) {
      return true;
    }
    const spotlight = snapshot["ksmappyon.install.spotlight"];
    if (spotlight && typeof spotlight === "object" && Boolean(spotlight.installedAt)) {
      return true;
    }
    const nonEmptyKeys = [
      "submittedCache",
      "unipa.autosave.entries",
      "unipa.hidden.portal-items",
      "unipa.questionnaire.course-map",
      "unipa.profile.course-state",
      "unipa.enrolled.courses",
      "unipa.deadline.entries",
      "unipa.questionnaire.entries",
      "unipa.test.entries",
      "unipa.lesson.bulletins"
    ];
    for (const key of nonEmptyKeys) {
      if (hasNonEmptyCollection(snapshot[key])) return true;
    }
    if (typeof snapshot["unipa.custom.bg-image"] === "string" && snapshot["unipa.custom.bg-image"].trim().length > 0) {
      return true;
    }
    return false;
  }

  function detectLegacyExistingUser(snapshot, options = {}) {
    const now = Number.isFinite(Number(options.now)) ? Number(options.now) : Date.now();
    const config = { ...(namespace.license.DEFAULT_CONFIG || gate.DEFAULT_CONFIG), ...(options.config || {}) };
    const installDetails = options.installDetails || null;
    const bag = snapshot && typeof snapshot === "object" ? snapshot : {};
    const meta = bag["ksmappyon.install.meta"];
    const earliestTimestamp = extractEarliestLegacyTimestamp(bag, now);
    const cutoffMs = Date.parse(String(config.legacyCutoffAt || DEFAULT_LEGACY_CUTOFF_AT));

    if (meta && typeof meta === "object" && meta.legacyEligible === false) {
      return { eligible: false, reason: "recorded-new-install", earliestTimestamp };
    }
    if (meta && typeof meta === "object" && meta.legacyEligible === true) {
      return { eligible: true, reason: "recorded-legacy-user", earliestTimestamp };
    }
    if (installDetails?.reason === "update") {
      return { eligible: true, reason: "extension-update", earliestTimestamp };
    }
    if (Number.isFinite(earliestTimestamp) && Number.isFinite(cutoffMs) && earliestTimestamp < cutoffMs) {
      return { eligible: true, reason: "before-cutoff-date", earliestTimestamp };
    }
    if (hasLegacyStorageFootprint(bag)) {
      return { eligible: true, reason: "legacy-storage-footprint", earliestTimestamp };
    }
    return {
      eligible: false,
      reason: installDetails?.reason === "install" ? "new-install" : "no-legacy-signal",
      earliestTimestamp
    };
  }

  function createLegacyAutoLicenseRecord({ now = Date.now(), reason = "legacy" } = {}) {
    const ts = Number.isFinite(Number(now)) ? Number(now) : Date.now();
    return {
      status: "active",
      key: "",
      keyMasked: "",
      provider: LEGACY_AUTO_PROVIDER,
      plan: "Pro（既存ユーザー特典）",
      autoGranted: true,
      grantReason: String(reason || "legacy"),
      verifiedAt: new Date(ts).toISOString(),
      expiresAt: ""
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
    const config = { ...(namespace.license.DEFAULT_CONFIG || gate.DEFAULT_CONFIG), ...(options.config || {}) };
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
    const config = { ...(namespace.license.DEFAULT_CONFIG || gate.DEFAULT_CONFIG), ...(options.config || {}) };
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
    ...gate,
    LEGACY_MIN_VALID_EPOCH_MS,
    LEGACY_STORAGE_KEYS,
    normalizeLicenseKey,
    isValidKeyFormat,
    maskLicenseKey,
    sanitizePublicRecord,
    extractEarliestLegacyTimestamp,
    hasLegacyStorageFootprint,
    detectLegacyExistingUser,
    createLegacyAutoLicenseRecord,
    verifyLicenseRemote,
    deactivateLicenseRemote
  };
  globalThis.UnipaExt = namespace;
})();
