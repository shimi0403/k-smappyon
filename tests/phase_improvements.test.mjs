import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const readSrc = (...parts) => fs.readFileSync(path.join(root, ...parts), "utf8");

function loadInSandbox(relPaths, extra = {}) {
  const sandbox = {
    console,
    URL,
    URLSearchParams,
    Date,
    Math,
    JSON,
    Set,
    Map,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    Promise,
    setTimeout,
    clearTimeout,
    UnipaExt: {},
    ...extra
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  for (const rel of relPaths) {
    const abs = path.join(root, rel);
    vm.runInContext(fs.readFileSync(abs, "utf8"), sandbox, { filename: abs });
  }
  return sandbox;
}

test("Phase1: utils.isExtensionMutationOnly はホバー/フォーカスのみのクラス変更を無視し実質変更は検知する", () => {
  const sb = loadInSandbox(["src/shared/constants.js", "src/shared/utils.js"]);
  const { isExtensionMutationOnly } = sb.UnipaExt.utils;
  const normalTarget = { nodeType: 1, className: "ui-button ui-state-default ui-state-hover", closest: () => null };
  assert.equal(isExtensionMutationOnly([{
    type: "attributes",
    attributeName: "class",
    oldValue: "ui-button ui-state-default",
    target: normalTarget
  }], { ignoreHoverFocus: true }), true);

  const activeTarget = { nodeType: 1, className: "ui-tabs-panel ui-helper-hidden", closest: () => null };
  assert.equal(isExtensionMutationOnly([{
    type: "attributes",
    attributeName: "class",
    oldValue: "ui-tabs-panel",
    target: activeTarget
  }], { ignoreHoverFocus: true }), false);

  const extNode = { nodeType: 1, closest: (sel) => (sel.includes("data-unipa-extension") ? {} : null) };
  assert.equal(isExtensionMutationOnly([{
    type: "childList",
    target: normalTarget,
    addedNodes: [extNode],
    removedNodes: []
  }]), true);
});

test("Phase2: themeUtils が背景画像の横位置・縦位置 CSS 変数をクランプ適用し OFF で削除する", () => {
  const sb = loadInSandbox(["src/shared/theme_utils.js"]);
  const { applyCustomBackgroundAttributes } = sb.UnipaExt.themeUtils;
  const props = new Map();
  const html = {
    dataset: {},
    style: {
      setProperty: (k, v) => props.set(k, v),
      removeProperty: (k) => props.delete(k)
    }
  };
  assert.equal(applyCustomBackgroundAttributes(html, {
    extensionEnabled: true,
    customBgEnabled: true,
    customBgPositionX: -80,
    customBgPositionY: 200
  }, { hasImage: true }), true);
  assert.equal(props.get("--unipa-bg-pos-x"), "-50%");
  assert.equal(props.get("--unipa-bg-pos-y"), "150%");
  assert.equal(props.get("--unipa-bg-offset-x"), "-100%");
  assert.equal(props.get("--unipa-bg-offset-y"), "100%");

  assert.equal(applyCustomBackgroundAttributes(html, {
    extensionEnabled: true,
    customBgEnabled: false
  }, { hasImage: true }), false);
  assert.equal(props.has("--unipa-bg-pos-x"), false);
  assert.equal(props.has("--unipa-bg-pos-y"), false);
  assert.equal(props.has("--unipa-bg-offset-x"), false);
  assert.equal(props.has("--unipa-bg-scale"), false);
});

test("Phase2: courseColoring.extractTimetableCourseName が時間割セルから純粋な科目名を抽出する", () => {
  const sb = loadInSandbox(["src/shared/utils.js", "src/content/course_coloring.js"]);
  const { extractTimetableCourseName } = sb.UnipaExt.courseColoring;
  const cell = {
    closest: () => null,
    querySelector: () => null,
    innerText: "5468\nメディア論\n三谷文栄\n遠隔/渋谷\n2単位"
  };
  assert.equal(extractTimetableCourseName(cell), "メディア論");
  const emptyCell = { closest: () => null, querySelector: () => null, innerText: "―" };
  assert.equal(extractTimetableCourseName(emptyCell), "");
});

test("Phase4: license.js の形式検証・マスク・未構成時安全動作・LemonSqueezy/BOOTH検証・機能ゲート", async () => {
  const sb = loadInSandbox(["src/shared/license_gate.js", "src/shared/license.js"]);
  const lic = sb.UnipaExt.license;

  assert.equal(lic.isValidKeyFormat("KSMP-A1B2-C3D4-E5F6"), true);
  assert.equal(lic.isValidKeyFormat("12345678-90AB-CDEF-1234-567890ABCDEF"), true);
  assert.equal(lic.isValidKeyFormat("short"), false);
  assert.match(lic.maskLicenseKey("KSMP-A1B2-C3D4-E5F6"), /\*+-E5F6$/);

  // DEFAULT_CONFIG は GitHub 公開版（ライセンス認証なし・全機能無料）構成
  assert.equal(lic.DEFAULT_CONFIG.provider, "none");
  assert.equal(lic.DEFAULT_CONFIG.boothVerifyEndpoint, "");
  assert.equal(lic.DEFAULT_CONFIG.purchaseUrl, "");
  assert.equal(lic.isLicensingEnabled(), false);
  assert.deepEqual([...lic.DEFAULT_CONFIG.proFeatures], []);
  assert.equal(lic.isProActive(null), true);
  assert.equal(lic.isFeatureUnlocked("custom_theme", null), true);
  assert.equal(lic.isFeatureUnlocked("custom_bg", null), true);
  assert.equal(lic.isFeatureUnlocked("dashboard", null), true);

  const freeBuildGate = lic.applyFeatureGate(
    { customThemeEnabled: true, customBgEnabled: true, customBgAutoThemeEnabled: true, dashboardEnabled: true },
    null,
    { customTheme: true }
  );
  assert.equal(freeBuildGate.access.licensingEnabled, false);
  assert.equal(freeBuildGate.access.proActive, true);
  assert.equal(freeBuildGate.settings.customThemeEnabled, true);
  assert.equal(freeBuildGate.settings.customBgEnabled, true);
  assert.equal(freeBuildGate.settings.dashboardEnabled, true);
  assert.equal(freeBuildGate.previewing.customTheme, false);

  // provider="none" / "unconfigured" は形式不正キーでも外部通信せず即応答する
  let called = 0;
  const disabledRes = await lic.verifyLicenseRemote("short", {
    config: { provider: "none" },
    fetchImpl: async () => { called += 1; throw new Error("should not call"); }
  });
  assert.equal(called, 0);
  assert.equal(disabledRes.ok, true);
  assert.equal(disabledRes.disabled, true);

  const proConfig = {
    provider: "booth_worker",
    boothVerifyEndpoint: "https://example.workers.dev/verify",
    proFeatures: ["custom_theme", "custom_bg", "dashboard"]
  };
  const unconf = await lic.verifyLicenseRemote("short", {
    config: { ...proConfig, provider: "unconfigured" },
    fetchImpl: async () => { called += 1; throw new Error("should not call"); }
  });
  assert.equal(called, 0);
  assert.equal(unconf.ok, false);
  assert.equal(unconf.unconfigured, true);
  assert.equal(lic.isFeatureUnlocked("any_feature", null, Date.now(), proConfig), true);
  // 明示 Pro 構成時は3機能（カスタムカラー・背景画像・学習ダッシュボード）が未認証でロックされ、プレビューフラグで一時解放される
  assert.equal(lic.isLicensingEnabled(proConfig), true);
  assert.equal(lic.isFeatureUnlocked("custom_theme", null, Date.now(), proConfig), false);
  assert.equal(lic.isFeatureUnlocked("custom_bg", null, Date.now(), proConfig), false);
  assert.equal(lic.isFeatureUnlocked("dashboard", null, Date.now(), proConfig), false);

  const gatedFree = lic.applyFeatureGate(
    { customThemeEnabled: true, customBgEnabled: true, customBgAutoThemeEnabled: true, dashboardEnabled: true },
    null,
    {},
    Date.now(),
    proConfig
  );
  assert.equal(gatedFree.settings.customThemeEnabled, false);
  assert.equal(gatedFree.settings.customBgEnabled, false);
  assert.equal(gatedFree.settings.customBgAutoThemeEnabled, false);
  assert.equal(gatedFree.settings.dashboardEnabled, false);
  assert.equal(gatedFree.access.proActive, false);

  const gatedPreview = lic.applyFeatureGate(
    { customThemeEnabled: false, customBgEnabled: false, dashboardEnabled: false },
    null,
    { customTheme: true, dashboard: true },
    Date.now(),
    proConfig
  );
  assert.equal(gatedPreview.settings.customThemeEnabled, true);
  assert.equal(gatedPreview.settings.customBgEnabled, false);
  assert.equal(gatedPreview.settings.dashboardEnabled, true);
  assert.equal(gatedPreview.previewing.customTheme, true);
  assert.equal(gatedPreview.previewing.customBg, false);
  assert.equal(gatedPreview.previewing.dashboard, true);

  const activeRec = { status: "active", verifiedAt: new Date().toISOString(), expiresAt: "" };
  const gatedPro = lic.applyFeatureGate(
    { customThemeEnabled: true, customBgEnabled: true, dashboardEnabled: true },
    activeRec,
    {},
    Date.now(),
    proConfig
  );
  assert.equal(gatedPro.access.proActive, true);
  assert.equal(gatedPro.settings.customThemeEnabled, true);
  assert.equal(gatedPro.settings.customBgEnabled, true);
  assert.equal(gatedPro.settings.dashboardEnabled, true);
  assert.equal(gatedPro.previewing.dashboard, false);

  // BOOTH Worker 検証成功＆機能ゲート解放
  const boothRes = await lic.verifyLicenseRemote("KSMP-A1B2-C3D4-E5F6", {
    config: { provider: "booth_worker", boothVerifyEndpoint: "https://example.workers.dev/verify", proFeatures: ["pro_bg"] },
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ valid: true, plan: "Pro", instanceId: "inst-1", expiresAt: "" })
    })
  });
  assert.equal(boothRes.ok, true);
  assert.equal(boothRes.record.status, "active");
  assert.equal(lic.isFeatureUnlocked("pro_bg", boothRes.record, Date.now(), { provider: "booth_worker", proFeatures: ["pro_bg"] }), true);
  assert.equal(lic.isFeatureUnlocked("pro_bg", null, Date.now(), { provider: "booth_worker", proFeatures: ["pro_bg"] }), false);

  // Lemon Squeezy ストアID不一致拒否（meta.store_id 欠落時もバイパスさせない）
  const lsMismatch = await lic.verifyLicenseRemote("12345678-90AB-CDEF-1234-567890ABCDEF", {
    config: { provider: "lemonsqueezy", lemonSqueezyStoreId: "9999" },
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ activated: true, meta: { store_id: 1111 }, license_key: { status: "active" } })
    })
  });
  assert.equal(lsMismatch.ok, false);
  const lsMissingStore = await lic.verifyLicenseRemote("12345678-90AB-CDEF-1234-567890ABCDEF", {
    config: { provider: "lemonsqueezy", lemonSqueezyStoreId: "9999" },
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ activated: true, meta: {}, license_key: { status: "active" } })
    })
  });
  assert.equal(lsMissingStore.ok, false);

  // BOOTH Worker 端末解除: /verify から /deactivate へ { key, instanceId } を POST すること
  let deactReq = null;
  const boothDeact = await lic.deactivateLicenseRemote(
    { key: "KSMP-A1B2-C3D4-E5F6", instanceId: "inst-42", provider: "booth_worker" },
    {
      config: { provider: "booth_worker", boothVerifyEndpoint: "https://example.workers.dev/verify" },
      fetchImpl: async (url, init) => {
        deactReq = { url, method: init?.method, body: JSON.parse(init?.body || "{}") };
        return { ok: true, json: async () => ({ ok: true }) };
      }
    }
  );
  assert.equal(boothDeact.ok, true);
  assert.equal(deactReq?.url, "https://example.workers.dev/deactivate");
  assert.equal(deactReq?.method, "POST");
  assert.deepEqual(deactReq?.body, { key: "KSMP-A1B2-C3D4-E5F6", instanceId: "inst-42" });
});

test("構造ガード: 分割モジュール・レスポンシブCSS・サブ画面透過/ダーク・CWS提出テンプレートが完備されている", () => {
  const manifest = readSrc("manifest.json");
  for (const mod of ["login_session_helper.js", "material_bulk_dl.js", "official_theme_panel.js"]) {
    assert.ok(manifest.includes(mod), `manifest.json に ${mod} が含まれること`);
    assert.ok(fs.existsSync(path.join(root, "src", "content", mod)), `src/content/${mod} が存在すること`);
  }
  const appCss = readSrc("src", "content", "css", "app.css");
  assert.ok(appCss.includes("@media (max-width: 1024px)"), "2分割画面レスポンシブCSSが存在すること");
  assert.ok(appCss.includes("#unipa-local-draft-bar"), "ローカル下書き復元バーCSSが存在すること");

  const themeCss = readSrc("src", "content", "css", "theme.css");
  assert.ok(themeCss.includes("--unipa-bg-offset-x") && themeCss.includes("--unipa-bg-scale"), "背景位置・倍率CSS変数が適用されていること");
  assert.ok(themeCss.includes(".ui-datepicker"), "Datepicker半透明ルールが含まれること");

  const darkCss = readSrc("src", "content", "css", "dark_site.css");
  assert.ok(darkCss.includes(".ui-datepicker") && darkCss.includes(".quePanel"), "サブ画面ダーク補完が含まれること");

  const popupHtml = readSrc("src", "popup", "popup.html");
  assert.ok(popupHtml.includes("resetSettingsButton"), "設定のみ初期化ボタンがあること");
  assert.ok(popupHtml.includes("customBgPositionX") && popupHtml.includes("customBgPositionY"), "背景位置スライダーがあること");
  assert.ok(popupHtml.includes("licenseKeyInput"), "ライセンスキー入力UIがあること");
  assert.ok(popupHtml.includes("quickLicenseBar"), "設定画面上部に簡単ライセンス入力枠があること");
  assert.ok(popupHtml.includes("openFeaturesButton"), "機能一覧HTMLへのボタンがあること");
  assert.ok(popupHtml.includes("allowTestCopyPasteEnabled"), "テスト画面コピペ有効化トグルがあること");
  assert.ok(popupHtml.includes('data-pro-preview="dashboard"') && popupHtml.includes('data-pro-preview="customTheme"') && popupHtml.includes('data-pro-preview="customBg"'), "Pro 3機能のプレビューボタンがあること");
  const primarySection = popupHtml.match(/<details class="settings-section is-primary-group"[\s\S]*?<\/details>/)?.[0] || "";
  assert.equal(primarySection.includes("monospaceFontEnabled"), false, "等幅フォントが基本設定の先頭から下へ移動していること");
  const themeSection = popupHtml.match(/<details[^>]*>\s*<summary>外観・配色<\/summary>[\s\S]*?<\/details>/)?.[0] || "";
  assert.ok(themeSection.includes("monospaceFontEnabled"), "等幅フォントが外観・配色セクション末尾に配置されていること");

  const constantsSb = loadInSandbox(["src/shared/constants.js"]);
  assert.equal(constantsSb.UnipaExt.constants.defaults.allowTestCopyPasteEnabled, true, "allowTestCopyPasteEnabled 既定は true");
  assert.ok(fs.existsSync(path.join(root, "src", "features", "features.html")), "機能一覧HTMLが存在すること");
  assert.ok(fs.existsSync(path.join(root, "src", "features", "features.js")), "機能一覧JSが存在すること");
  assert.ok(fs.existsSync(path.join(root, "src", "features", "features.css")), "機能一覧CSSが存在すること");
  assert.ok(manifest.includes("src/features/features.html"), "manifest.json に features.html が含まれること");

  const swJs = readSrc("src", "background", "service_worker.js");
  const cacheBlock = swJs.match(/const UPDATE_CACHE_KEYS = \[[\s\S]*?\];/)?.[0] || "";
  assert.equal(cacheBlock.includes("licenseState"), false, "UPDATE_CACHE_KEYS にライセンス状態が含まれないこと");
  assert.equal(cacheBlock.includes("installSpotlight"), false, "UPDATE_CACHE_KEYS に初回スポットライトが含まれないこと");

  assert.ok(fs.existsSync(path.join(root, "docs", "store", "PRIVACY_POLICY.md")));
  assert.ok(fs.existsSync(path.join(root, "docs", "store", "CWS_SUBMISSION_TEMPLATE.md")));
  assert.ok(fs.existsSync(path.join(root, "docs", "monetization", "cloudflare-worker-booth.js")));
  assert.ok(fs.existsSync(path.join(root, "docs", "monetization", "wrangler.toml.example")));
  assert.ok(fs.existsSync(path.join(root, "scripts", "capture-store-screenshots.mjs")));
  const manifestObj = JSON.parse(manifest);
  assert.ok(readSrc("src", "welcome", "welcome.js").includes(`"${manifestObj.version}":`), "welcome.js に現行バージョンの RELEASE_NOTES が存在すること");
  assert.equal("update_url" in manifestObj, false, "GitHub公開版 manifest.json に update_url が含まれないこと");
});

test("レビュー修正回帰: date_utils・theme_utils・utils・service_workerファイル名サニタイズ・更新通知時の自動巡回抑止", async () => {
  // 1) date_utils: Invalid Date / 曜日直後スペース無し時刻 / 年なし期間表記 / 直近過去日付の非来年化
  const dateSb = loadInSandbox(["src/content/dashboard/date_utils.js"]);
  const du = dateSb.UnipaExt.dateUtils;
  assert.equal(du.formatRelative(new Date("invalid")), "期限未定");
  const noSpaceTime = du.extractDueDate("2026/05/10（日）17:00");
  assert.equal(noSpaceTime.getHours(), 17);
  assert.equal(noSpaceTime.getMinutes(), 0);
  const rangeEnd = du.extractDueDate("5/1 09:00 ～ 5/10 17:00");
  assert.equal(rangeEnd.getMonth(), 4);
  assert.equal(rangeEnd.getDate(), 10);
  assert.equal(rangeEnd.getHours(), 17);
  const threeDaysAgo = new Date(Date.now() - 3 * 86400000);
  const expiredShort = du.extractDueDate(`${threeDaysAgo.getMonth() + 1}/${threeDaysAgo.getDate()} 12:00`);
  assert.equal(du.formatRelative(expiredShort), "期限切れ");

  // 2) theme_utils.clampLessonColumns: null / "" / false で min ではなく fallback を返す
  const themeSb = loadInSandbox(["src/shared/theme_utils.js"]);
  assert.equal(themeSb.UnipaExt.themeUtils.clampLessonColumns(null, 3), 3);
  assert.equal(themeSb.UnipaExt.themeUtils.clampLessonColumns("", 3), 3);
  assert.equal(themeSb.UnipaExt.themeUtils.clampLessonColumns(false, 4), 4);

  // 3) utils: SVGAnimatedString / ViewState プレフィックス付き ID (postPartialForm 経由)
  const utilsSb = loadInSandbox(["src/shared/constants.js", "src/shared/utils.js"]);
  const u = utilsSb.UnipaExt.utils;
  const vsInput = { value: "OLD_VS" };
  const mockForm = {
    id: "funcForm",
    action: "https://ksmapy.kokugakuin.ac.jp/uprx/test.xhtml",
    querySelectorAll: () => [vsInput]
  };
  utilsSb.FormData = class MockFormData {
    constructor() { this.map = new Map(); }
    set(k, v) { this.map.set(k, v); }
    has(k) { return this.map.has(k); }
  };
  utilsSb.fetch = async () => ({
    ok: true,
    status: 200,
    text: async () => '<partial-response><changes><update id="j_id1:javax.faces.ViewState:0"><![CDATA[VS_TOKEN_123]]></update></changes></partial-response>'
  });
  const pfRes = await u.postPartialForm({ id: "btn", closest: () => mockForm });
  assert.equal(pfRes.ok, true);
  assert.equal(vsInput.value, "VS_TOKEN_123");
  const svgTarget = { nodeType: 1, className: { baseVal: "icon ui-state-hover" }, getAttribute: (n) => (n === "class" ? "icon ui-state-hover" : null), closest: () => null };
  assert.equal(u.isExtensionMutationOnly([{ type: "attributes", attributeName: "class", oldValue: "icon", target: svgTarget }], { ignoreHoverFocus: true }), true);

  // 4) service_worker: ファイル名サニタイズ (Windows予約名+拡張子 / 100文字切り詰め時の拡張子保持) & 未読更新通知時の自動巡回抑止
  const swSrc = readSrc("src", "background", "service_worker.js");
  assert.ok(swSrc.includes("updateNoticePending"), "service_worker.js が未読更新通知時に自動巡回を抑止すること");
  const matchReserve = swSrc.match(/const WINDOWS_RESERVED_NAME = (\/.*\/[gimsuy]*);/);
  assert.ok(matchReserve && new RegExp(matchReserve[1].slice(1, -2), "i").test("CON.pdf"), "CON.pdf を予約名として検出できること");
});

test("自動ログアウト対策: selectKeepaliveTab・session_keeper継続・拡張エラーコンテナでのタイムアウト検知", async () => {
  // 1) service_worker.selectKeepaliveTab: 複数タブ存在時でも安全な最新ログイン済みタブを1件選ぶ
  const swSb = {
    importScripts: () => {},
    self: null,
    chrome: {
      runtime: { onInstalled: { addListener() {} }, onStartup: { addListener() {} }, onMessage: { addListener() {} }, getManifest: () => ({ version: "2.5" }) },
      alarms: { onAlarm: { addListener() {} }, get: async () => null, clear: async () => {}, create: async () => {} },
      downloads: { onDeterminingFilename: { addListener() {} } }
    }
  };
  swSb.self = swSb;
  const swContext = loadInSandbox([
    "src/shared/constants.js",
    "src/shared/storage.js",
    "src/shared/utils.js",
    "src/shared/license_gate.js",
    "src/shared/license.js"
  ], swSb);
  swContext.self = swContext;
  swContext.importScripts = () => {};
  vm.runInContext(readSrc("src/background/service_worker.js"), swContext);
  const { selectKeepaliveTab } = swContext.UnipaExt.serviceWorkerHelpers;
  const picked = selectKeepaliveTab([
    { id: 1, url: "https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pky001/Pky00101.xhtml", active: true, lastAccessed: 9999, status: "complete" },
    { id: 2, url: "https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pky001/Pky00102.xhtml", active: false, lastAccessed: 2000, status: "complete", discarded: true },
    { id: 3, url: "https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pky001/Pky00102.xhtml", active: false, lastAccessed: 3000, status: "complete" },
    { id: 4, url: "https://ksmapy.kokugakuin.ac.jp/uprx/up/jg/jga007/Jga00703.xhtml", active: false, lastAccessed: 5000, status: "complete" }
  ]);
  assert.equal(picked?.id, 4, "複数タブでもログイン除外・discarded除外の上で最新タブを選ぶこと");
  const pickedActive = selectKeepaliveTab([
    { id: 3, url: "https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pky001/Pky00102.xhtml", active: true, lastAccessed: 1000, status: "complete" },
    { id: 4, url: "https://ksmapy.kokugakuin.ac.jp/uprx/up/jg/jga007/Jga00703.xhtml", active: false, lastAccessed: 5000, status: "complete" }
  ]);
  assert.equal(pickedActive?.id, 3, "activeなタブがあれば最優先すること");

  // 2) login_session_helper.detectSessionTimeoutErrorPage: #headerFormが残っていても可視の.errMessageに出たら検知する
  const helperSb = loadInSandbox(["src/shared/constants.js", "src/shared/utils.js", "src/content/login_session_helper.js"], {
    location: { origin: "https://ksmapy.kokugakuin.ac.jp", pathname: "/uprx/up/jg/jga007/Jga00703.xhtml", search: "" },
    document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    MutationObserver: class { observe() {} disconnect() {} }
  });
  const errNode = {
    innerText: "長時間操作が行われなかったため、自動的にログアウトされました。この画面を閉じてください。",
    closest: () => null
  };
  const docWithHeaderAndErr = {
    readyState: "complete",
    title: "K-SMAPYII",
    body: { innerText: "" },
    getElementById: (id) => (id === "headerForm" ? {} : null),
    querySelector: () => null,
    querySelectorAll: (sel) => (String(sel).includes("errMessage") ? [errNode] : [])
  };
  assert.equal(
    helperSb.UnipaExt.loginSessionHelper.detectSessionTimeoutErrorPage(docWithHeaderAndErr, helperSb.location),
    true,
    "ヘッダーが残る場合でも可視エラーコンテナ内の自動ログアウト文言を検知すること"
  );

  // 3) session_keeper: 3秒以内の操作直後はdeferred、3秒超過後はテキスト入力中でもkeepaliveリクエストを発火し「維持」で完了すること
  const docListeners = new Map();
  const rootAttrs = new Map();
  const rootNode = {
    dataset: { unipaPage: "portal" },
    setAttribute: (k, v) => rootAttrs.set(k, v),
    getAttribute: (k) => rootAttrs.get(k) || null
  };
  let fakeNow = 1_700_000_000_000;
  class FakeDate extends Date {
    constructor(...args) {
      super(...(args.length ? args : [fakeNow]));
    }
    static now() {
      return fakeNow;
    }
  }
  const winListeners = new Map();
  const textField = {
    value: "下書き入力中の長文テキスト",
    defaultValue: "",
    disabled: false,
    closest: () => null,
    matches: () => true
  };
  const keeperSb = loadInSandbox(["src/shared/constants.js", "src/shared/utils.js"], {
    Date: FakeDate,
    location: { hostname: "ksmapy.kokugakuin.ac.jp", href: "https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pky001/Pky00102.xhtml", pathname: "/uprx/up/pk/pky001/Pky00102.xhtml" },
    chrome: { runtime: { onMessage: { addListener() {} } } },
    Event: class MockEvent { constructor(type) { this.type = type; } },
    window: { addEventListener: (t, fn) => winListeners.set(t, fn), removeEventListener: (t) => winListeners.delete(t) },
    document: {
      documentElement: rootNode,
      activeElement: textField,
      title: "K-SMAPYII",
      visibilityState: "visible",
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: (sel) => (String(sel).includes("textarea") ? [textField] : []),
      addEventListener: (t, fn) => docListeners.set(t, fn),
      removeEventListener: (t) => docListeners.delete(t),
      dispatchEvent: (ev) => {
        if (ev.type === "unipa-ui-helper:session-request") {
          const req = JSON.parse(rootAttrs.get("data-unipa-session-request") || "{}");
          rootAttrs.set("data-unipa-session-response", JSON.stringify({ id: req.id, ok: true, state: "維持" }));
          docListeners.get("unipa-ui-helper:session-response")?.();
        }
      }
    }
  });
  keeperSb.window = keeperSb;
  keeperSb.window.addEventListener = (t, fn) => winListeners.set(t, fn);
  keeperSb.window.removeEventListener = (t) => winListeners.delete(t);
  vm.runInContext(readSrc("src/content/session_keeper.js"), keeperSb);
  keeperSb.UnipaExt.sessionKeeper.start();
  const freshRes = await keeperSb.UnipaExt.sessionKeeper.ping({ allowRetry: false });
  assert.equal(freshRes.skipped, "fresh", "開始直後60秒以内は二重通信しないこと");

  fakeNow += 120_000;
  winListeners.get("pointerdown")?.();
  const defRes = await keeperSb.UnipaExt.sessionKeeper.ping({ allowRetry: false });
  assert.equal(defRes.deferred, true, "直近3秒以内の操作直後は瞬間競合回避で一旦延期すること");

  fakeNow += 5_000;
  const keepRes = await keeperSb.UnipaExt.sessionKeeper.ping({ allowRetry: false });
  assert.equal(keepRes.ok, true);
  assert.equal(keepRes.state, "維持", "3秒超過後はテキスト入力中でもサーバー維持を実行すること");
  keeperSb.UnipaExt.sessionKeeper.stop();
});

test("履修授業の掲示: scanEnrolledCourses・matchEnrolledCourse・掲示スキャン・mergeLessonBulletins が正確に抽出・統合する", () => {
  function makeMockEl(opts = {}) {
    const classSet = new Set(String(opts.className || "").split(/\s+/).filter(Boolean));
    const el = {
      tagName: String(opts.tagName || "DIV").toUpperCase(),
      id: opts.id || "",
      className: String(opts.className || ""),
      textContent: opts.textContent || "",
      checked: Boolean(opts.checked),
      dataset: { ...(opts.dataset || {}) },
      attributes: { ...(opts.attrs || {}) },
      children: [],
      parentElement: null,
      classList: {
        contains: (c) => classSet.has(c),
        add: (c) => classSet.add(c),
        remove: (c) => classSet.delete(c)
      },
      hasAttribute: (k) => Object.prototype.hasOwnProperty.call(el.attributes, k),
      getAttribute: (k) => (Object.prototype.hasOwnProperty.call(el.attributes, k) ? el.attributes[k] : null),
      closest: (sel) => {
        const parts = String(sel || "").split(",").map((s) => s.trim()).filter(Boolean);
        let cur = el;
        while (cur) {
          if (parts.some((p) => {
            if (p.startsWith("#")) return cur.id === p.slice(1);
            if (p.startsWith(".")) return cur.classList.contains(p.slice(1));
            if (p === "[data-unipa-extension]") return Object.prototype.hasOwnProperty.call(cur.attributes, "data-unipa-extension") || Boolean(cur.dataset.unipaExtension);
            if (p === "[data-unipa-ext-panel]") return Object.prototype.hasOwnProperty.call(cur.attributes, "data-unipa-ext-panel") || Boolean(cur.dataset.unipaExtPanel);
            return false;
          })) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelectorAll: (sel) => {
        const parts = String(sel || "").split(",").map((s) => s.trim()).filter(Boolean);
        const res = [];
        const matchOne = (node, p) => {
          const tokens = p.split(/\s+/).filter(Boolean);
          const leaf = tokens[tokens.length - 1];
          let ok = false;
          if (leaf === "a") ok = node.tagName === "A";
          else if (leaf === "p") ok = node.tagName === "P";
          else if (leaf === "dl.keiji" || leaf === "dl#keiji") ok = node.tagName === "DL" && (node.id === "keiji" || node.classList.contains("keiji"));
          else if (leaf === "input[type='radio'][value='1']") ok = node.tagName === "INPUT" && node.getAttribute("type") === "radio" && node.getAttribute("value") === "1";
          else if (leaf === ".ui-button.ui-state-active") ok = node.classList.contains("ui-button") && node.classList.contains("ui-state-active");
          else if (leaf.startsWith(".")) ok = node.classList.contains(leaf.slice(1));
          else if (leaf.startsWith("li.")) ok = node.tagName === "LI" && node.classList.contains(leaf.slice(3));
          else if (leaf === "[data-unipa-timetable-course]") ok = Boolean(node.dataset?.unipaTimetableCourse);
          if (!ok) return false;
          if (tokens.length === 1) return true;
          const ancestorSpec = tokens[tokens.length - 2];
          return Boolean(node.parentElement?.closest?.(ancestorSpec));
        };
        const walk = (node) => {
          for (const child of node.children) {
            if (parts.some((p) => matchOne(child, p))) res.push(child);
            walk(child);
          }
        };
        walk(el);
        return res;
      },
      querySelector: (sel) => el.querySelectorAll(sel)[0] || null,
      append: (...nodes) => {
        nodes.filter(Boolean).forEach((n) => {
          n.parentElement = el;
          el.children.push(n);
        });
        return el;
      },
      cloneNode: () => makeMockEl({
        tagName: el.tagName,
        id: el.id,
        className: el.className,
        textContent: el.textContent,
        dataset: el.dataset,
        attrs: el.attributes
      })
    };
    return el;
  }

  const card1 = makeMockEl({ tagName: "DIV", className: "lessonArea" });
  const title1 = makeMockEl({ tagName: "P", className: "lessonTitle", textContent: "憲法論A 【火曜2限】(1042)" });
  const detail1 = makeMockEl({ tagName: "DIV", className: "lessonDetail" });
  detail1.append(makeMockEl({ tagName: "A", textContent: "佐藤 花子" }));
  const keijiArea1 = makeMockEl({ tagName: "DIV", className: "lessonKeijiArea" });
  const kRow1 = makeMockEl({ tagName: "P" });
  kRow1.append(
    makeMockEl({ tagName: "SPAN", className: "signPortal signPortalKeiji", textContent: "掲示" }),
    makeMockEl({ tagName: "SPAN", className: "textDate", textContent: "2099/10/05" }),
    makeMockEl({ tagName: "A", className: "textTitle", textContent: "第3回講義レジュメ配布" })
  );
  keijiArea1.append(kRow1);
  card1.append(title1, detail1, keijiArea1);

  const portalLessonList = makeMockEl({ tagName: "DIV", id: "portalLessonList" });
  portalLessonList.append(card1);

  const impRowCourse = makeMockEl({ tagName: "LI", className: "ui-datalist-item" });
  impRowCourse.append(
    makeMockEl({ tagName: "SPAN", className: "signPortal signPortalKeiji", textContent: "掲示" }),
    makeMockEl({ tagName: "SPAN", className: "textDate", textContent: "2099/10/08" }),
    makeMockEl({ tagName: "A", className: "textTitle", textContent: "教室変更のお知らせ" }),
    makeMockEl({ tagName: "SPAN", className: "textFrom", textContent: "[佐藤　花子]" })
  );
  const impRowDup = makeMockEl({ tagName: "LI", className: "ui-datalist-item" });
  impRowDup.append(
    makeMockEl({ tagName: "SPAN", className: "signPortal signPortalKeiji", textContent: "掲示" }),
    makeMockEl({ tagName: "SPAN", className: "textDate", textContent: "2099/10/05" }),
    makeMockEl({ tagName: "A", className: "textTitle", textContent: "第3回講義レジュメ配布" }),
    makeMockEl({ tagName: "SPAN", className: "textFrom", textContent: "[憲法論A]" })
  );
  const impRowOffice = makeMockEl({ tagName: "LI", className: "ui-datalist-item" });
  impRowOffice.append(
    makeMockEl({ tagName: "SPAN", className: "signPortal signPortalKeiji", textContent: "掲示" }),
    makeMockEl({ tagName: "SPAN", className: "textDate", textContent: "2099/10/09" }),
    makeMockEl({ tagName: "A", className: "textTitle", textContent: "奨学金申請の全体案内" }),
    makeMockEl({ tagName: "SPAN", className: "textFrom", textContent: "[教学事務部 教務課]" })
  );
  const impRowOtherCourse = makeMockEl({ tagName: "LI", className: "ui-datalist-item" });
  impRowOtherCourse.append(
    makeMockEl({ tagName: "SPAN", className: "signPortal signPortalKeiji", textContent: "掲示" }),
    makeMockEl({ tagName: "SPAN", className: "textDate", textContent: "2099/10/09" }),
    makeMockEl({ tagName: "A", className: "textTitle", textContent: "他科目の補講" }),
    makeMockEl({ tagName: "SPAN", className: "textFrom", textContent: "[量子力学特論]" })
  );
  const impRowTask = makeMockEl({ tagName: "LI", className: "ui-datalist-item" });
  impRowTask.append(
    makeMockEl({ tagName: "SPAN", className: "signPortal signPortalKadai", textContent: "課題" }),
    makeMockEl({ tagName: "SPAN", className: "textDate", textContent: "2099/10/10" }),
    makeMockEl({ tagName: "A", className: "textTitle", textContent: "課題1" }),
    makeMockEl({ tagName: "SPAN", className: "textFrom", textContent: "[憲法論A]" })
  );
  const portalSupport = makeMockEl({ tagName: "DIV", id: "portalSupport" });
  portalSupport.append(impRowCourse, impRowDup, impRowOffice, impRowOtherCourse, impRowTask);

  const mockDoc = makeMockEl({ tagName: "BODY" });
  mockDoc.append(portalLessonList, portalSupport);

  const sb = loadInSandbox([
    "src/shared/constants.js",
    "src/shared/selectors.js",
    "src/shared/storage.js",
    "src/shared/utils.js",
    "src/content/dashboard/constants.js",
    "src/content/dashboard/date_utils.js",
    "src/content/dashboard/classification_utils.js",
    "src/content/dashboard/data_processor.js",
    "src/content/dashboard/scanner.js"
  ]);
  const { scanner, dataProcessor } = sb.UnipaExt;

  const courses = scanner.scanEnrolledCourses(mockDoc);
  assert.equal(courses.length, 1);
  assert.equal(courses[0].name, "憲法論A");
  assert.deepEqual(courses[0].teachers, ["佐藤 花子"]);

  assert.equal(scanner.matchEnrolledCourse({ title: "休講案内", from: "教学事務部 教務課", courses }), "");
  assert.equal(scanner.matchEnrolledCourse({ title: "憲法論Aの補講について", from: "教学事務部", courses }), "憲法論A");
  assert.equal(scanner.matchEnrolledCourse({ title: "教室変更のお知らせ", from: "佐藤　花子", courses }), "憲法論A");

  const portalBulletins = scanner.scanPortalLessonBulletins(mockDoc, courses);
  assert.equal(portalBulletins.length, 2, "授業掲示2件のみ抽出し重複・事務・未履修・課題を除外すること");
  assert.equal(portalBulletins[0].source, "portal-lesson");
  assert.equal(portalBulletins[1].title, "教室変更のお知らせ");
  assert.equal(portalBulletins[1].lessonName, "憲法論A");

  // 掲示板ページ (.rishuJugyoButton) 走査: 授業カテゴリのみ採用し、他カテゴリを除外
  const bPanel = makeMockEl({ tagName: "DIV", className: "ui-tabs-panel" });
  const toggleOwn = makeMockEl({ tagName: "DIV", className: "rishuJugyoButton" });
  toggleOwn.append(makeMockEl({ tagName: "INPUT", attrs: { type: "radio", value: "1" }, checked: true }));
  const dlLesson = makeMockEl({
    tagName: "DL",
    id: "keiji",
    className: "keiji",
    textContent: "授業に関する連絡 オンデマンド公開案内 [山田 一郎] 2099/10/11"
  });
  dlLesson.append(
    makeMockEl({ tagName: "SPAN", className: "keijiCategory", textContent: "授業に関する連絡" }),
    makeMockEl({ tagName: "A", className: "ui-commandlink", textContent: "オンデマンド公開案内" }),
    makeMockEl({ tagName: "I", className: "iconColorNew" })
  );
  const dlNonLesson = makeMockEl({
    tagName: "DL",
    id: "keiji",
    className: "keiji",
    textContent: "（学部）教務に関するお知らせ 履修登録注意 [教務課] 2099/10/12"
  });
  dlNonLesson.append(
    makeMockEl({ tagName: "SPAN", className: "keijiCategory", textContent: "（学部）教務に関するお知らせ" }),
    makeMockEl({ tagName: "A", className: "ui-commandlink", textContent: "履修登録注意" })
  );
  bPanel.append(toggleOwn, dlLesson, dlNonLesson);
  const bDoc = makeMockEl({ tagName: "BODY" });
  bDoc.append(bPanel);

  const pageBulletins = scanner.scanBulletinPageLessonBulletins(bDoc, courses);
  assert.equal(pageBulletins.length, 1, "「自分に関する掲示のみ」選択中は授業カテゴリのみ全件採用すること");
  assert.equal(pageBulletins[0].title, "オンデマンド公開案内");
  assert.equal(pageBulletins[0].isNew, true);

  // mergeLessonBulletins: 日付降順・別曜日の授業掲示保持・全件一覧スキャン時の更新
  const existing = [
    { id: "old-tue", title: "火曜授業の古い連絡", lessonName: "マクロ経済学", date: "2099/10/01", source: "portal-lesson", lastSeenAt: new Date().toISOString() },
    { id: "expired", title: "1ヶ月以上前の連絡", lessonName: "憲法論A", date: "2020/01/01", source: "portal-lesson", lastSeenAt: "2020-02-01T00:00:00.000Z" }
  ];
  const mergedDay = dataProcessor.mergeLessonBulletins(existing, portalBulletins, {
    fullLessonListScanned: false,
    portalSupportScanned: true,
    activeDayCourseKeys: [scanner.normalizeCourseMatchKey("憲法論A")]
  });
  assert.equal(mergedDay.some((item) => item.title === "火曜授業の古い連絡"), true, "日表示時は他曜日科目の既存授業掲示を保持すること");
  assert.equal(mergedDay.some((item) => item.title === "1ヶ月以上前の連絡"), false, "30日超過キャッシュは整理されること");
  assert.equal(mergedDay[0].date, "2099/10/08", "日付降順で新しい掲示が先頭に来ること");

  const mergedFull = dataProcessor.mergeLessonBulletins(mergedDay, portalBulletins, {
    fullLessonListScanned: true,
    portalSupportScanned: true
  });
  assert.equal(mergedFull.some((item) => item.title === "火曜授業の古い連絡"), false, "#portalLessonList 全件走査時は消えたportal-lessonを整理すること");
});

test("履修授業の掲示(回帰防止): 【第n回】重複衝突回避・2文字教員一致・休講/補講カテゴリ・空日表示カード保護・空textTitle救済", () => {
  function makeMockEl(opts = {}) {
    const classSet = new Set(String(opts.className || "").split(/\s+/).filter(Boolean));
    const el = {
      tagName: String(opts.tagName || "DIV").toUpperCase(),
      id: opts.id || "",
      className: String(opts.className || ""),
      textContent: opts.textContent || "",
      checked: Boolean(opts.checked),
      dataset: { ...(opts.dataset || {}) },
      attributes: { ...(opts.attrs || {}) },
      children: [],
      parentElement: null,
      classList: {
        contains: (c) => classSet.has(c),
        add: (c) => classSet.add(c),
        remove: (c) => classSet.delete(c)
      },
      hasAttribute: (k) => Object.prototype.hasOwnProperty.call(el.attributes, k),
      getAttribute: (k) => (Object.prototype.hasOwnProperty.call(el.attributes, k) ? el.attributes[k] : null),
      closest: (sel) => {
        const parts = String(sel || "").split(",").map((s) => s.trim()).filter(Boolean);
        let cur = el;
        while (cur) {
          if (parts.some((p) => {
            if (p.startsWith("#")) return cur.id === p.slice(1);
            if (p.startsWith(".")) return cur.classList.contains(p.slice(1));
            if (p === "[data-unipa-extension]") return Object.prototype.hasOwnProperty.call(cur.attributes, "data-unipa-extension") || Boolean(cur.dataset.unipaExtension);
            if (p === "[data-unipa-ext-panel]") return Object.prototype.hasOwnProperty.call(cur.attributes, "data-unipa-ext-panel") || Boolean(cur.dataset.unipaExtPanel);
            return false;
          })) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelectorAll: (sel) => {
        const parts = String(sel || "").split(",").map((s) => s.trim()).filter(Boolean);
        const res = [];
        const matchOne = (node, p) => {
          const tokens = p.split(/\s+/).filter(Boolean);
          const leaf = tokens[tokens.length - 1];
          let ok = false;
          if (leaf === "a") ok = node.tagName === "A";
          else if (leaf === "p") ok = node.tagName === "P";
          else if (leaf === "dl.keiji" || leaf === "dl#keiji") ok = node.tagName === "DL" && (node.id === "keiji" || node.classList.contains("keiji"));
          else if (leaf === "input[type='radio'][value='1']") ok = node.tagName === "INPUT" && node.getAttribute("type") === "radio" && node.getAttribute("value") === "1";
          else if (leaf === ".ui-button.ui-state-active") ok = node.classList.contains("ui-button") && node.classList.contains("ui-state-active");
          else if (leaf.startsWith(".")) ok = node.classList.contains(leaf.slice(1));
          if (!ok) return false;
          if (tokens.length === 1) return true;
          const ancestorSpec = tokens[tokens.length - 2];
          return Boolean(node.parentElement?.closest?.(ancestorSpec));
        };
        const walk = (node) => {
          for (const child of node.children) {
            if (parts.some((p) => matchOne(child, p))) res.push(child);
            walk(child);
          }
        };
        walk(el);
        return res;
      },
      querySelector: (sel) => el.querySelectorAll(sel)[0] || null,
      append: (...nodes) => {
        nodes.filter(Boolean).forEach((n) => {
          n.parentElement = el;
          el.children.push(n);
        });
        return el;
      }
    };
    return el;
  }

  const sb = loadInSandbox([
    "src/shared/constants.js",
    "src/shared/selectors.js",
    "src/shared/storage.js",
    "src/shared/utils.js",
    "src/content/dashboard/constants.js",
    "src/content/dashboard/date_utils.js",
    "src/content/dashboard/classification_utils.js",
    "src/content/dashboard/data_processor.js",
    "src/content/dashboard/scanner.js"
  ]);
  const { scanner, dataProcessor } = sb.UnipaExt;

  const card = makeMockEl({ tagName: "DIV", className: "lessonArea" });
  card.append(makeMockEl({ tagName: "P", className: "lessonTitle", textContent: "経済学基礎" }));
  const detail = makeMockEl({ tagName: "DIV", className: "lessonDetail" });
  detail.append(makeMockEl({ tagName: "A", textContent: "林 茂" }));
  const keijiArea = makeMockEl({ tagName: "DIV", className: "lessonKeijiArea" });
  const r1 = makeMockEl({ tagName: "P" });
  r1.append(
    makeMockEl({ tagName: "SPAN", className: "signPortal signPortalKeiji", textContent: "掲示" }),
    makeMockEl({ tagName: "SPAN", className: "textDate", textContent: "2099/11/12" }),
    makeMockEl({ tagName: "A", className: "textTitle", textContent: "【第1回】講義資料を公開しました" })
  );
  const r2 = makeMockEl({ tagName: "P" });
  r2.append(
    makeMockEl({ tagName: "SPAN", className: "signPortal signPortalKeiji", textContent: "掲示" }),
    makeMockEl({ tagName: "SPAN", className: "textDate", textContent: "2099/11/12" }),
    makeMockEl({ tagName: "A", className: "textTitle", textContent: "【第2回】講義資料を公開しました" })
  );
  const rCourse = makeMockEl({ tagName: "P" });
  rCourse.append(
    makeMockEl({ tagName: "SPAN", className: "signPortal signPortalCourse", textContent: "コース" }),
    makeMockEl({ tagName: "SPAN", className: "textDate", textContent: "2099/03/31" }),
    makeMockEl({ tagName: "A", className: "textTitle", textContent: "コース教材のお知らせ" })
  );
  const r3SameTitleNewDate = makeMockEl({ tagName: "P" });
  r3SameTitleNewDate.append(
    makeMockEl({ tagName: "SPAN", className: "signPortal signPortalKeiji", textContent: "掲示" }),
    makeMockEl({ tagName: "SPAN", className: "textDate", textContent: "2099/11/10" }),
    makeMockEl({ tagName: "SPAN", className: "textTitle", textContent: "" }),
    makeMockEl({ tagName: "A", textContent: "【補足】レジュメ更新" })
  );
  const r4SameTitlePrevDate = makeMockEl({ tagName: "P" });
  r4SameTitlePrevDate.append(
    makeMockEl({ tagName: "SPAN", className: "signPortal signPortalKeiji", textContent: "掲示" }),
    makeMockEl({ tagName: "SPAN", className: "textDate", textContent: "2099/11/03" }),
    makeMockEl({ tagName: "A", className: "textTitle", textContent: "【補足】レジュメ更新" })
  );
  keijiArea.append(r1, r2, rCourse, r3SameTitleNewDate, r4SameTitlePrevDate);
  card.append(detail, keijiArea);

  const ll = makeMockEl({ tagName: "DIV", id: "portalLessonList" });
  ll.append(card);
  const doc = makeMockEl({ tagName: "BODY" });
  doc.append(ll);

  const courses = scanner.scanEnrolledCourses(doc);
  assert.equal(scanner.matchEnrolledCourse({ title: "臨時休講", from: "林 茂", courses }), "経済学基礎", "2文字教員名で一致すること");

  const scannedPortal = scanner.scanPortalLessonBulletins(doc, courses);
  assert.equal(scannedPortal.length, 4, "コース学習を除外し、【第n回】違い・別日付同タイトル・空textTitle+a行がすべて抽出されること");
  assert.equal(scannedPortal.some((item) => item.signText === "コース"), false, "signPortalCourse(コース)は掲示一覧から除外すること");

  const legacyWithCourse = [
    { id: "legacy-course", type: "コース", signText: "コース", signClass: "signPortal signPortalCourse", title: "古いコース教材", lessonName: "経済学基礎", date: "2099/03/31", source: "portal-lesson", lastSeenAt: new Date().toISOString() }
  ];
  const merged = dataProcessor.mergeLessonBulletins(legacyWithCourse, scannedPortal, { fullLessonListScanned: false });
  assert.equal(merged.length, 4, "mergeLessonBulletinsで既存のコース混入レコードを掃除し、【第1回】と【第2回】・別日付同タイトルを残すこと");

  // 日表示カードに掲示行が無い (activeDayCourseKeys=[]) ときは既存 portal-lesson を維持する
  const preservedOnEmptyDay = dataProcessor.mergeLessonBulletins(merged, [], {
    fullLessonListScanned: false,
    portalSupportScanned: true,
    activeDayCourseKeys: []
  });
  assert.equal(preservedOnEmptyDay.length, 4, "日表示に掲示行が無いときは既存のportal-lessonキャッシュを保持すること");

  // 掲示板: 休講情報・時間割変更、タイトル内日付/[...] 誤抽出防止、bulletinPageScanned:false で既存保持
  const bPanel = makeMockEl({ tagName: "DIV", className: "ui-tabs-panel" });
  const toggleOwn = makeMockEl({ tagName: "DIV", className: "rishuJugyoButton" });
  toggleOwn.append(makeMockEl({ tagName: "INPUT", attrs: { type: "radio", value: "1" }, checked: true }));
  const cancelDl = makeMockEl({
    tagName: "DL",
    id: "keiji",
    className: "keiji",
    textContent: "休講情報 【休講】2099/12/05 2限 [対象全員] [林 茂] 2099/12/02"
  });
  cancelDl.append(
    makeMockEl({ tagName: "SPAN", className: "keijiCategory", textContent: "休講情報" }),
    makeMockEl({ tagName: "A", className: "ui-commandlink", textContent: "【休講】2099/12/05 2限 [対象全員]" })
  );
  const roomDl = makeMockEl({
    tagName: "DL",
    id: "keiji",
    className: "keiji",
    textContent: "教室変更 教室変更のお知らせ [林 茂] 2099/12/01"
  });
  roomDl.append(
    makeMockEl({ tagName: "SPAN", className: "keijiCategory", textContent: "教室変更" }),
    makeMockEl({ tagName: "A", className: "ui-commandlink", textContent: "教室変更のお知らせ" })
  );
  bPanel.append(toggleOwn, cancelDl, roomDl);
  const bDoc = makeMockEl({ tagName: "BODY" });
  bDoc.append(bPanel);

  const pageBulletins = scanner.scanBulletinPageLessonBulletins(bDoc, courses);
  assert.equal(pageBulletins.length, 2, "休講情報・教室変更カテゴリも掲示板走査で取得されること");
  assert.equal(pageBulletins[0].date, "2099/12/02", "タイトル内の実施日ではなく末尾の公開日を抽出すること");
  assert.equal(pageBulletins[0].from, "林 茂", "タイトル内の角括弧ではなく差出人を抽出すること");
  assert.equal(pageBulletins[0].lessonName, "経済学基礎", "2文字教員名から履修科目名を紐付けること");

  // 他タブ走査 (0件等) でも bulletinPageScanned:false なら既存 bulletin-page が消えない
  const preservedBulletin = dataProcessor.mergeLessonBulletins(pageBulletins, [], { bulletinPageScanned: false });
  assert.equal(preservedBulletin.length, 2, "掲示板の空タブ等を開いても既存bulletin-pageキャッシュを消さないこと");
});

test("履修授業の掲示(非表示同期・既読保持): 科目名/教員名/生科目名での双方向非表示一致と確認済掲示の非隠し", () => {
  const sb = loadInSandbox([
    "src/shared/constants.js",
    "src/shared/selectors.js",
    "src/shared/storage.js",
    "src/shared/utils.js",
    "src/content/dashboard/constants.js",
    "src/content/dashboard/date_utils.js",
    "src/content/dashboard/classification_utils.js",
    "src/content/dashboard/data_processor.js"
  ]);
  const { dataProcessor } = sb.UnipaExt;

  const title = "休講および補講連絡";
  // 1) 公式「履修授業」タブ側で生科目名（または教員名のみ）で非表示登録
  const hiddenByRawCourse = {
    "hid:notice:休講および補講連絡|経済学基礎【火曜2限】(1042)": {
      type: "掲示",
      title,
      lessonName: "経済学基礎 【火曜2限】(1042)"
    }
  };
  const hiddenByTeacher = {
    "hid:notice:休講および補講連絡|林茂": {
      type: "掲示",
      title,
      lessonName: "林 茂"
    }
  };
  const bulletinEntry = {
    type: "掲示",
    title,
    lessonName: "経済学基礎",
    from: "林 茂",
    rawLessonName: "経済学基礎 【火曜2限】(1042)",
    date: "2099/11/05"
  };
  const otherCourseEntry = {
    type: "掲示",
    title,
    lessonName: "憲法論A",
    from: "佐藤 花子",
    date: "2099/11/05"
  };
  assert.equal(dataProcessor.isHiddenItem(bulletinEntry, hiddenByRawCourse), true, "生科目名キーの非表示と一致すること");
  assert.equal(dataProcessor.isHiddenItem(bulletinEntry, hiddenByTeacher), true, "教員名キーの非表示と一致すること");
  assert.equal(dataProcessor.isHiddenItem(otherCourseEntry, hiddenByRawCourse), false, "別科目の同名掲示は誤非表示にしないこと");
  assert.equal(dataProcessor.isHiddenItem(otherCourseEntry, hiddenByTeacher), false, "別科目の同名掲示を教員名キーで誤非表示にしないこと");

  // 2) 一度取得された掲示は、既読になり公式DOMから消えた状態 (fullLessonListScanned:false, portalSupportScanned:false) でも保持される
  const existing = [{
    id: "b-persist-1",
    type: "掲示",
    title: "確認済の授業連絡",
    lessonName: "経済学基礎",
    from: "林 茂",
    date: "2099/11/01",
    source: "portal-lesson",
    lastSeenAt: new Date().toISOString()
  }];
  const keptAfterRead = dataProcessor.mergeLessonBulletins(existing, [], {
    fullLessonListScanned: false,
    portalSupportScanned: false,
    activeDayCourseKeys: []
  });
  assert.equal(keptAfterRead.length, 1, "既読等で公式一覧から消えても既定維持モードでは掲示キャッシュを保持すること");
});

test("履修授業の掲示: 共通判定は文言とクラスの両方でコース教材を除外する", () => {
  const sb = loadInSandbox([
    "src/shared/constants.js",
    "src/content/dashboard/data_processor.js"
  ]);
  const check = sb.UnipaExt.dataProcessor.isNonLessonBulletinSign;
  assert.equal(typeof check, "function", "除外判定が dataProcessor から公開されること");
  assert.equal(check("掲示", "signPortal signPortalCourse"), true, "signText が掲示でもコースのクラスなら除外すること");
  assert.equal(check("コース", "signPortal signPortalKeiji"), true, "クラスが通常でも文言がコースなら除外すること");
  assert.equal(check("掲示", "signPortal signPortalKeiji"), false, "通常の授業掲示は除外しないこと");
  assert.equal(check("", "signPortal signPortalKeiji"), false, "文言が空の通常掲示は除外しないこと");
});

test("履修授業の掲示: scanner 単体でもコース教材を除外する (dataProcessor 未読込時)", () => {
  const sb = loadInSandbox([
    "src/shared/constants.js",
    "src/shared/utils.js",
    "src/content/dashboard/scanner.js"
  ]);
  const { scanner } = sb.UnipaExt;
  assert.equal(typeof scanner.isBulletinKind, "function", "isBulletinKind が公開されること");
  const signEl = (className) => ({
    className,
    classList: { contains: (c) => className.split(/\s+/).includes(c) }
  });
  assert.equal(scanner.isBulletinKind("掲示", signEl("signPortal signPortalCourse")), false, "dataProcessor 未読込でもコースクラスを除外すること");
  assert.equal(scanner.isBulletinKind("コース", signEl("signPortal signPortalKeiji")), false, "文言コースを除外すること");
  assert.equal(scanner.isBulletinKind("掲示", signEl("signPortal signPortalKeiji")), true, "通常掲示は通過させること");
});

test("ライセンス端末識別子: getOrCreateLicenseDeviceId は端末固有IDを永続化し handleLicenseVerify へ渡す", async () => {
  const memStore = new Map();
  const swSb = {
    importScripts: () => {},
    self: null,
    crypto: { randomUUID: () => "11112222-3333-4444-5555-666677778888" },
    chrome: {
      runtime: { onInstalled: { addListener() {} }, onStartup: { addListener() {} }, onMessage: { addListener() {} }, getManifest: () => ({ version: "2.5" }) },
      alarms: { onAlarm: { addListener() {} }, get: async () => null, clear: async () => {}, create: async () => {} },
      downloads: { onDeterminingFilename: { addListener() {} } },
      storage: {
        local: {
          get: async (keys) => {
            const list = Array.isArray(keys) ? keys : [keys];
            const out = {};
            for (const k of list) {
              if (memStore.has(k)) out[k] = memStore.get(k);
            }
            return out;
          },
          set: async (obj) => {
            for (const [k, v] of Object.entries(obj || {})) memStore.set(k, v);
          },
          remove: async (keys) => {
            const list = Array.isArray(keys) ? keys : [keys];
            for (const k of list) memStore.delete(k);
          }
        }
      }
    }
  };
  swSb.self = swSb;
  const swContext = loadInSandbox([
    "src/shared/constants.js",
    "src/shared/storage.js",
    "src/shared/utils.js",
    "src/shared/license_gate.js",
    "src/shared/license.js"
  ], swSb);
  swContext.self = swContext;
  swContext.importScripts = () => {};
  vm.runInContext(readSrc("src", "background", "service_worker.js"), swContext);

  const helpers = swContext.UnipaExt.serviceWorkerHelpers;
  const firstId = await helpers.getOrCreateLicenseDeviceId();
  assert.equal(firstId, "ksmappyon-11112222-3333-4444-5555-666677778888");
  assert.equal(memStore.get(swContext.UnipaExt.constants.storageKeys.licenseDeviceId), firstId);

  // 2回目以降は保存済みIDを再利用すること
  swContext.crypto.randomUUID = () => "99999999-9999-9999-9999-999999999999";
  const secondId = await helpers.getOrCreateLicenseDeviceId();
  assert.equal(secondId, firstId);

  // handleLicenseVerify が端末固有 instanceName を渡すこと
  let capturedOptions = null;
  swContext.UnipaExt.license.isLicensingEnabled = () => true;
  swContext.UnipaExt.license.verifyLicenseRemote = async (rawKey, options) => {
    capturedOptions = { rawKey, options };
    return {
      ok: true,
      record: {
        status: "active",
        key: rawKey,
        keyMasked: "************-E5F6",
        provider: "booth_worker",
        plan: "Pro",
        instanceId: "inst-1",
        verifiedAt: new Date().toISOString(),
        expiresAt: ""
      }
    };
  };

  const verifyRes = await helpers.handleLicenseVerify("KSMP-A1B2-C3D4-E5F6");
  assert.equal(verifyRes.ok, true);
  assert.equal(capturedOptions?.options?.instanceName, firstId);
});

test("既存ユーザーのみプレミアム自動認証: 日付カットオフ・独自検知関数・SW自動付与と新規ガードが正確に動作する", async () => {
  const sb = loadInSandbox(["src/shared/constants.js", "src/shared/license_gate.js", "src/shared/license.js"]);
  const lic = sb.UnipaExt.license;
  const storageKeys = sb.UnipaExt.constants.storageKeys;
  const cutoff = "2026-12-07T20:00:00+09:00";
  const proConfig = {
    provider: "booth_worker",
    boothVerifyEndpoint: "https://example.workers.dev/verify",
    proFeatures: ["custom_theme", "custom_bg", "dashboard"],
    cacheGraceMs: 7 * 24 * 60 * 60 * 1000,
    legacyCutoffAt: cutoff
  };

  // 1. detectLegacyExistingUser の単体分岐テスト
  const byUpdate = lic.detectLegacyExistingUser(
    {},
    { installDetails: { reason: "update", previousVersion: "2.5" }, config: proConfig }
  );
  assert.equal(byUpdate.eligible, true);
  assert.equal(byUpdate.reason, "extension-update");

  const byUpdateNoPrev = lic.detectLegacyExistingUser(
    {},
    { installDetails: { reason: "update" }, config: proConfig }
  );
  assert.equal(byUpdateNoPrev.eligible, true);
  assert.equal(byUpdateNoPrev.reason, "extension-update");

  const bySpotlightBeforeCutoff = lic.detectLegacyExistingUser(
    { [storageKeys.installSpotlight]: { pending: false, installedAt: "2026-12-01T12:00:00+09:00" } },
    { config: proConfig }
  );
  assert.equal(bySpotlightBeforeCutoff.eligible, true);
  assert.equal(bySpotlightBeforeCutoff.reason, "before-cutoff-date");

  const byNoticeBeforeCutoff = lic.detectLegacyExistingUser(
    {
      [storageKeys.updateNotice]: {
        version: "2.5",
        dismissedAt: "2026-12-07T19:59:59+09:00",
        recordedAt: "2026-11-20T09:00:00+09:00"
      },
      [storageKeys.deadlineEntries]: [{ dueAt: "2025-05-01T10:00:00+09:00", title: "過去課題" }],
      [storageKeys.lessonBulletins]: [{ postedDate: "2025-04-01", title: "過去掲示" }]
    },
    { config: proConfig }
  );
  assert.equal(byNoticeBeforeCutoff.eligible, true);
  assert.equal(byNoticeBeforeCutoff.reason, "before-cutoff-date");
  assert.equal(
    byNoticeBeforeCutoff.earliestTimestamp,
    Date.parse("2026-11-20T09:00:00+09:00"),
    "deadlineEntries/lessonBulletins内の過去日付文字列は誤抽出せず、updateNoticeの最古日時のみを使うこと"
  );
  assert.equal(
    lic.extractEarliestLegacyTimestamp({
      [storageKeys.deadlineEntries]: [{ dueAt: "2025-05-01T10:00:00+09:00" }],
      [storageKeys.lessonBulletins]: [{ postedDate: "2025-04-01" }]
    }),
    null,
    "コンテンツ配列内の日付文字列から経過日時は抽出しないこと"
  );

  const byFootprintWithoutTimestamp = lic.detectLegacyExistingUser(
    {
      [storageKeys.settings]: { autoRefreshModeOffMigrated20261021: true },
      [storageKeys.submittedCache]: { "course::task": true }
    },
    { config: proConfig }
  );
  assert.equal(byFootprintWithoutTimestamp.eligible, true);
  assert.equal(byFootprintWithoutTimestamp.reason, "legacy-storage-footprint");

  const emptyInstall = lic.detectLegacyExistingUser(
    {},
    { installDetails: { reason: "install" }, config: proConfig }
  );
  assert.equal(emptyInstall.eligible, false);
  assert.equal(emptyInstall.reason, "new-install");

  const emptyNoSignal = lic.detectLegacyExistingUser({}, { config: proConfig });
  assert.equal(emptyNoSignal.eligible, false);
  assert.equal(emptyNoSignal.reason, "no-legacy-signal");

  // 新規確定ユーザーは後から設定や提出済みキャッシュが増え、将来のアップデートを受けても昇格しない
  const recordedNewAfterUsage = lic.detectLegacyExistingUser(
    {
      [storageKeys.installMeta]: { legacyEligible: false, firstInstalledAt: "2026-12-08T10:00:00+09:00", firstInstalledVersion: "2.5.1" },
      [storageKeys.settings]: { dashboardEnabled: false },
      [storageKeys.submittedCache]: { "k1": { submittedAt: "2026-12-08T11:00:00+09:00" } },
      [storageKeys.installSpotlight]: { installedAt: "2026-11-01T00:00:00+09:00" }
    },
    { installDetails: { reason: "update", previousVersion: "2.5.1" }, config: proConfig }
  );
  assert.equal(recordedNewAfterUsage.eligible, false);
  assert.equal(recordedNewAfterUsage.reason, "recorded-new-install");

  // 既存確定メタがあればキャッシュが空でも既存ユーザーとして通す
  const recordedLegacyEmpty = lic.detectLegacyExistingUser(
    { [storageKeys.installMeta]: { legacyEligible: true } },
    { config: proConfig }
  );
  assert.equal(recordedLegacyEmpty.eligible, true);
  assert.equal(recordedLegacyEmpty.reason, "recorded-legacy-user");

  // 2. createLegacyAutoLicenseRecord と isProActive の 7 日超永続性テスト
  const grantedAt = Date.parse("2026-12-07T21:00:00+09:00");
  const autoRec = lic.createLegacyAutoLicenseRecord({ now: grantedAt, reason: "before-cutoff-date" });
  assert.equal(lic.isLegacyAutoRecord(autoRec), true);
  assert.equal(lic.isProActive(autoRec, grantedAt + 365 * 24 * 60 * 60 * 1000, proConfig), true, "365日後も自動認証は有効のまま維持されること");
  const pub = lic.sanitizePublicRecord({ ...autoRec, key: "SECRET-KEY" });
  assert.equal(pub.autoGranted, true);
  assert.equal(pub.grantReason, "before-cutoff-date");
  assert.equal("key" in pub, false);

  // 3. service_worker.js の統合テスト（Pro モード / Free モード / clearLocalData 耐性）
  const createSwHarness = ({ licensingEnabled, initialStorage = {} }) => {
    const memStore = new Map(Object.entries(initialStorage));
    const getCalls = [];
    let onInstalledHandler = null;
    const swSb = {
      importScripts: () => {},
      self: null,
      crypto: { randomUUID: () => "aaaa1111-bbbb-cccc-dddd-eeeeffff0000" },
      chrome: {
        runtime: {
          onInstalled: { addListener: (fn) => { onInstalledHandler = fn; } },
          onStartup: { addListener: () => {} },
          onMessage: { addListener: () => {} },
          getManifest: () => ({ version: "2.5" })
        },
        alarms: { onAlarm: { addListener: () => {} }, get: async () => null, clear: async () => {}, create: async () => {} },
        downloads: { onDeterminingFilename: { addListener: () => {} } },
        tabs: { query: async () => [] },
        action: { setIcon: async () => {}, setBadgeText: async () => {}, setTitle: async () => {} },
        storage: {
          local: {
            get: async (keys) => {
              getCalls.push(Array.isArray(keys) ? [...keys] : keys);
              if (!keys) return Object.fromEntries(memStore.entries());
              const list = Array.isArray(keys) ? keys : [keys];
              const out = {};
              for (const k of list) {
                if (memStore.has(k)) out[k] = memStore.get(k);
              }
              return out;
            },
            set: async (obj) => {
              for (const [k, v] of Object.entries(obj || {})) memStore.set(k, v);
            },
            remove: async (keys) => {
              const list = Array.isArray(keys) ? keys : [keys];
              for (const k of list) memStore.delete(k);
            }
          }
        }
      }
    };
    swSb.self = swSb;
    const ctx = loadInSandbox([
      "src/shared/constants.js",
      "src/shared/storage.js",
      "src/shared/utils.js",
      "src/shared/license_gate.js",
      "src/shared/license.js"
    ], swSb);
    ctx.self = ctx;
    ctx.importScripts = () => {};
    if (licensingEnabled) {
      ctx.UnipaExt.license.DEFAULT_CONFIG = Object.freeze({ ...proConfig });
      ctx.UnipaExt.license.isLicensingEnabled = (cfg = ctx.UnipaExt.license.DEFAULT_CONFIG) => cfg.provider !== "none" && cfg.proFeatures.length > 0;
      ctx.UnipaExt.license.isProActive = (rec, now = Date.now(), cfg = ctx.UnipaExt.license.DEFAULT_CONFIG) => {
        if (!ctx.UnipaExt.license.isLicensingEnabled(cfg)) return true;
        if (!rec || rec.status !== "active") return false;
        if (ctx.UnipaExt.license.isLegacyAutoRecord(rec)) return true;
        const verifiedAt = Date.parse(rec.verifiedAt || "");
        return Number.isFinite(verifiedAt) && now - verifiedAt <= cfg.cacheGraceMs;
      };
      ctx.UnipaExt.license.detectLegacyExistingUser = (snapshot, opts = {}) =>
        lic.detectLegacyExistingUser(snapshot, { ...opts, config: proConfig });
    }
    vm.runInContext(readSrc("src", "background", "service_worker.js"), ctx);
    return { ctx, memStore, getCalls, triggerInstalled: (details) => onInstalledHandler?.(details) };
  };

  // (a) update イベント経由で自動認証付与 + 2回目以降の2キーファストパス確認
  const hUpdate = createSwHarness({ licensingEnabled: true });
  hUpdate.triggerInstalled({ reason: "update", previousVersion: "2.4" });
  const statusAfterUpdate = await hUpdate.ctx.UnipaExt.serviceWorkerHelpers.handleLicenseStatus();
  assert.equal(statusAfterUpdate.active, true);
  assert.equal(statusAfterUpdate.record.autoGranted, true);
  assert.equal(statusAfterUpdate.record.provider, "legacy_auto");
  assert.equal(hUpdate.memStore.get(storageKeys.installMeta)?.legacyEligible, true);

  hUpdate.getCalls.length = 0;
  const statusFastLegacy = await hUpdate.ctx.UnipaExt.serviceWorkerHelpers.handleLicenseStatus();
  assert.equal(statusFastLegacy.active, true);
  assert.equal(
    hUpdate.getCalls.some((k) => Array.isArray(k) && k.includes("unipa.custom.bg-image")),
    false,
    "既存ユーザー確定後は重い背景画像を含む15キーを再読み込みしないこと"
  );

  // (b) カットオフ前日時入り既存プロファイル（unpacked 上書き想定）で自動認証付与 + clearLocalData 耐性
  const hLegacyProfile = createSwHarness({
    licensingEnabled: true,
    initialStorage: {
      [storageKeys.installSpotlight]: { pending: false, installedAt: "2026-12-01T00:00:00+09:00" }
    }
  });
  const statusLegacy = await hLegacyProfile.ctx.UnipaExt.serviceWorkerHelpers.handleLicenseStatus();
  assert.equal(statusLegacy.active, true);
  assert.equal(statusLegacy.record.grantReason, "before-cutoff-date");
  await hLegacyProfile.ctx.UnipaExt.storage.clearLocalData();
  assert.equal(hLegacyProfile.memStore.get(storageKeys.licenseState)?.provider, "legacy_auto", "キャッシュ削除でも自動認証が消えないこと");
  assert.equal(hLegacyProfile.memStore.get(storageKeys.installMeta)?.legacyEligible, true, "キャッシュ削除でも既存確定メタが消えないこと");

  // (c) 新規インストール -> installMeta.legacyEligible=false -> その後に設定やキャッシュができても自動認証されない
  const hNewUser = createSwHarness({ licensingEnabled: true });
  hNewUser.triggerInstalled({ reason: "install" });
  const statusNew1 = await hNewUser.ctx.UnipaExt.serviceWorkerHelpers.handleLicenseStatus();
  assert.equal(statusNew1.active, false);
  assert.equal(hNewUser.memStore.get(storageKeys.installMeta)?.legacyEligible, false);

  await hNewUser.ctx.UnipaExt.storage.write({
    [storageKeys.settings]: { dashboardEnabled: true },
    [storageKeys.submittedCache]: { "c1::t1": true }
  });
  hNewUser.getCalls.length = 0;
  const statusNew2 = await hNewUser.ctx.UnipaExt.serviceWorkerHelpers.handleLicenseStatus();
  assert.equal(statusNew2.active, false, "新規ユーザーは設定・キャッシュ作成後も自動認証されないこと");
  assert.equal(
    hNewUser.getCalls.some((k) => Array.isArray(k) && k.includes("unipa.custom.bg-image")),
    false,
    "新規確定ユーザーも2キーファストパスで重い背景画像を読み込まないこと"
  );

  // (d) 既定の認証なし版 (provider="none") では licenseState / installMeta を書き込まないこと
  const hFree = createSwHarness({ licensingEnabled: false });
  hFree.triggerInstalled({ reason: "install" });
  await hFree.ctx.UnipaExt.serviceWorkerHelpers.handleLicenseStatus();
  assert.equal(hFree.memStore.has(storageKeys.licenseState), false);
  assert.equal(hFree.memStore.has(storageKeys.installMeta), false);
});
