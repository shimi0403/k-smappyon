import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function loadServiceWorker({ settings = {}, sessionInit = {}, openTabs = [] } = {}) {
  const removedTabIds = [];
  const sessionStore = { ...sessionInit };
  const localStore = { "unipa.settings": settings };
  const swContext = {
    URL,
    Date,
    Set,
    Map,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Promise,
    Math,
    JSON,
    console,
    setTimeout,
    clearTimeout,
    importScripts: (...relPaths) => {
      for (const rel of relPaths) {
        const full = path.resolve(root, "src/background", rel);
        vm.runInContext(fs.readFileSync(full, "utf8"), sandbox, { filename: full });
      }
    },
    chrome: {
      runtime: {
        getManifest: () => ({ version: "2.4" }),
        getURL: (p) => `chrome-extension://test/${p}`,
        onInstalled: { addListener: () => {} },
        onStartup: { addListener: () => {} },
        onMessage: { addListener: () => {} }
      },
      alarms: {
        onAlarm: { addListener: () => {} },
        clear: async () => {},
        get: async () => null,
        create: async () => {}
      },
      action: {
        setIcon: async () => {},
        setTitle: async () => {}
      },
      downloads: {
        onDeterminingFilename: { addListener: () => {} }
      },
      storage: {
        local: {
          get: async (keys) => {
            if (typeof keys === "string") return { [keys]: localStore[keys] };
            if (Array.isArray(keys)) {
              const out = {};
              keys.forEach((k) => { if (k in localStore) out[k] = localStore[k]; });
              return out;
            }
            return { ...localStore };
          },
          set: async (obj) => { Object.assign(localStore, obj); },
          remove: async (keys) => {
            (Array.isArray(keys) ? keys : [keys]).forEach((k) => { delete localStore[k]; });
          }
        },
        session: {
          get: async (key) => (typeof key === "string" ? { [key]: sessionStore[key] } : { ...sessionStore }),
          set: async (obj) => { Object.assign(sessionStore, obj); },
          remove: async (key) => { delete sessionStore[key]; }
        }
      },
      tabs: {
        query: async (q = {}) => openTabs.filter((tab) => {
          if (q.windowId != null && tab.windowId !== q.windowId) return false;
          if (q.url && q.url.includes("ksmapy.kokugakuin.ac.jp") && !String(tab.url || "").includes("ksmapy.kokugakuin.ac.jp")) return false;
          return true;
        }),
        remove: async (id) => { removedTabIds.push(id); },
        create: async () => ({}),
        sendMessage: async () => ({ ok: true })
      }
    }
  };
  swContext.self = swContext;
  swContext.globalThis = swContext;
  const sandbox = vm.createContext(swContext);
  const swPath = path.join(root, "src/background/service_worker.js");
  vm.runInContext(fs.readFileSync(swPath, "utf8"), sandbox, { filename: swPath });
  return {
    helpers: sandbox.UnipaExt.serviceWorkerHelpers,
    removedTabIds,
    sessionStore
  };
}

test("isLoginEntryUrl: /uprx/up/pk/pky001/ 等のログイン入口を検出し、Pky00102 やゲスト画面は除外する", () => {
  const { helpers } = loadServiceWorker();
  const loginUrls = [
    "https://ksmapy.kokugakuin.ac.jp/",
    "https://ksmapy.kokugakuin.ac.jp/uprx",
    "https://ksmapy.kokugakuin.ac.jp/uprx/",
    "https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pky001/",
    "https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pky001",
    "https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pky001/Pky00101.xhtml",
    "https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pky501/",
    "https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pky501/Pky50101.xhtml",
    "https://ksmapy.kokugakuin.ac.jp/uprx/ShibbolethAuthServlet",
    "https://ksmapy.kokugakuin.ac.jp/uprx/MobileShibbolethAuthServlet"
  ];
  for (const url of loginUrls) {
    assert.equal(helpers.isLoginEntryUrl(url), true, `${url} はログイン入口として判定されるべき`);
  }

  const nonLoginUrls = [
    "https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pky001/Pky00102.xhtml",
    "https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pky501/Pky50102.xhtml",
    "https://ksmapy.kokugakuin.ac.jp/uprx/up/bs/bsa001/Bsa00101.xhtml",
    "https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pky001/Pky00101.xhtml?guestlogin=Kmh006",
    "https://example.com/uprx/"
  ];
  for (const url of nonLoginUrls) {
    assert.equal(helpers.isLoginEntryUrl(url), false, `${url} はログイン入口として誤判定してはいけない`);
  }
});

test("closeStaleLoginTabs: tabsMap が空でも /uprx/up/pk/pky001/ 等のログインタブを閉じ、ピン留め・ゲスト・ポータル別タブは保護する", async () => {
  const openTabs = [
    { id: 10, windowId: 1, pinned: false, url: "https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pky001/" },
    { id: 11, windowId: 1, pinned: false, url: "https://ksmapy.kokugakuin.ac.jp/uprx/" },
    { id: 12, windowId: 1, pinned: true, url: "https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pky001/" },
    { id: 13, windowId: 1, pinned: false, url: "https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pky001/Pky00101.xhtml?guestlogin=Kmh006" },
    { id: 14, windowId: 1, pinned: false, url: "https://ksmapy.kokugakuin.ac.jp/uprx/up/bs/bsa001/Bsa00101.xhtml" },
    { id: 20, windowId: 1, pinned: false, url: "https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pky001/Pky00102.xhtml" }
  ];
  const { helpers, removedTabIds } = loadServiceWorker({
    settings: { extensionEnabled: true, closeStaleLoginTabsEnabled: true },
    openTabs
  });

  await helpers.closeStaleLoginTabs(
    { route: "portal", loggedIn: true },
    { tab: openTabs[5] },
    { extensionEnabled: true, closeStaleLoginTabsEnabled: true }
  );

  assert.deepEqual(removedTabIds.sort((a, b) => a - b), [10, 11]);
});

test("closeStaleLoginTabs: route=unknown でも loggedIn=true なら閉じ、設定OFF時は閉じない", async () => {
  const openTabs = [
    { id: 10, windowId: 1, pinned: false, url: "https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pky001/" },
    { id: 20, windowId: 1, pinned: false, url: "https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pky001/Pky00102.xhtml" }
  ];
  const { helpers, removedTabIds } = loadServiceWorker({ openTabs });

  await helpers.closeStaleLoginTabs(
    { route: "unknown", loggedIn: true },
    { tab: openTabs[1] },
    { extensionEnabled: true, closeStaleLoginTabsEnabled: false }
  );
  assert.deepEqual(removedTabIds, []);

  await helpers.closeStaleLoginTabs(
    { route: "unknown", loggedIn: true },
    { tab: openTabs[1] },
    { extensionEnabled: true, closeStaleLoginTabsEnabled: true }
  );
  assert.deepEqual(removedTabIds, [10]);
});

test("closeStaleLoginTabs: ゲストログイン画面 (?guestlogin=) の表示では通常ログインタブを誤って閉じない", async () => {
  const openTabs = [
    { id: 10, windowId: 1, pinned: false, url: "https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pky001/" },
    { id: 15, windowId: 1, pinned: false, url: "https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pky001/Pky00101.xhtml?guestlogin=Kmh006" }
  ];
  const { helpers, removedTabIds } = loadServiceWorker({ openTabs });

  await helpers.closeStaleLoginTabs(
    { route: "unknown", loggedIn: true },
    { tab: openTabs[1] },
    { extensionEnabled: true, closeStaleLoginTabsEnabled: true }
  );
  assert.deepEqual(removedTabIds, []);
});

test("earlyUx.rescueStuckVisibility: 公式 *{visibility:hidden;} が解除されずに止まったログイン後画面を救済する", () => {
  const appended = [];
  const foucStyle = { id: "", textContent: "*{visibility:hidden;}", media: "", sheet: { disabled: false } };
  const extStyle = { id: "unipa-early-logo-hide", textContent: "html[data-unipa-logo-hide-header] img{visibility:hidden!important;}", media: "", sheet: { disabled: false } };
  const htmlEl = {
    dataset: {},
    classList: { add: () => {}, remove: () => {} },
    appendChild: () => {}
  };
  let bodyVisibility = "hidden";
  let hasShell = true;
  let hasLoginForm = false;

  const sandbox = vm.createContext({
    Set, Array, Object, String, Number, Boolean, RegExp, JSON, Math, Date,
    setTimeout: () => 1,
    clearTimeout: () => {},
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    location: { pathname: "/uprx/up/pk/pky001/Pky00102.xhtml" },
    window: {
      matchMedia: () => ({ matches: false }),
      addEventListener: () => {},
      removeEventListener: () => {}
    },
    getComputedStyle: () => ({ visibility: bodyVisibility }),
    document: {
      readyState: "loading",
      documentElement: htmlEl,
      head: { appendChild: (el) => appended.push(el) },
      body: {},
      cookie: "",
      createElement: (tag) => ({ tagName: tag.toUpperCase(), style: {}, dataset: {}, getAttribute: () => "" }),
      getElementById: (id) => (id === "loginForm" && hasLoginForm ? {} : null),
      querySelector: (sel) => (sel.includes("#headerForm") && hasShell ? {} : null),
      querySelectorAll: (sel) => (sel === "style" ? [foucStyle, extStyle] : []),
      addEventListener: () => {}
    },
    MutationObserver: class { observe() {} disconnect() {} },
    UnipaExt: {}
  });
  sandbox.globalThis = sandbox;
  const earlyPath = path.join(root, "src/content/early_ux.js");
  vm.runInContext(fs.readFileSync(earlyPath, "utf8"), sandbox, { filename: earlyPath });

  // 正常時 (visible) は何もしない
  bodyVisibility = "visible";
  assert.equal(sandbox.UnipaExt.earlyUx.rescueStuckVisibility(), false);
  assert.equal(foucStyle.media, "");

  // ログイン画面では発動しない
  bodyVisibility = "hidden";
  hasLoginForm = true;
  assert.equal(sandbox.UnipaExt.earlyUx.rescueStuckVisibility(), false);

  // 本文シェル無しの空ページでは発動しない
  hasLoginForm = false;
  hasShell = false;
  assert.equal(sandbox.UnipaExt.earlyUx.rescueStuckVisibility(), false);

  // ログイン後画面で *{visibility:hidden;} が詰まっていれば救済する
  hasShell = true;
  assert.equal(sandbox.UnipaExt.earlyUx.rescueStuckVisibility(), true);
  assert.equal(foucStyle.media, "not all");
  assert.equal(foucStyle.sheet.disabled, true);
  assert.equal(extStyle.media, "");
  assert.equal(htmlEl.dataset.unipaFoucRescued, "true");
  assert.equal(appended.some((el) => el.href === "/uprx/css/visible.css"), true);
});

function loadPageEnhancerHelpers() {
  const sandbox = vm.createContext({
    Set, Map, Array, Object, String, Number, Boolean, RegExp, JSON, Math, Date, URL, URLSearchParams,
    setTimeout: () => 1,
    clearTimeout: () => {},
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    location: { origin: "https://ksmapy.kokugakuin.ac.jp", pathname: "/uprx/up/pk/pky001/Pky00102.xhtml", search: "" },
    document: {
      title: "",
      body: { innerText: "", textContent: "" },
      documentElement: { dataset: {}, classList: { add: () => {}, remove: () => {} } },
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {}
    },
    MutationObserver: class { observe() {} disconnect() {} },
    UnipaExt: {
      utils: {
        el: () => ({}),
        button: () => ({}),
        createSvgIcon: () => null,
        normalizeText: (v) => String(v || "").replace(/[\s\u3000]+/g, " ").trim(),
        debugLog: () => {}
      }
    }
  });
  sandbox.globalThis = sandbox;
  const loginHelperPath = path.join(root, "src/content/login_session_helper.js");
  vm.runInContext(fs.readFileSync(loginHelperPath, "utf8"), sandbox, { filename: loginHelperPath });
  const enhancerPath = path.join(root, "src/content/page_enhancer.js");
  vm.runInContext(fs.readFileSync(enhancerPath, "utf8"), sandbox, { filename: enhancerPath });
  return sandbox.UnipaExt.pageEnhancer;
}

function makeFakeDoc({ title = "", bodyText = "", ids = {}, anchors = [] } = {}) {
  return {
    title,
    body: { innerText: bodyText, textContent: bodyText },
    getElementById: (id) => ids[id] || null,
    querySelectorAll: (sel) => (sel === "a[href]" ? anchors : [])
  };
}

test("pageEnhancer.detectSessionTimeoutErrorPage: 長時間放置タイムアウトのエラーページを検出し、別画面競合・メンテ・通常画面は除外する", () => {
  const { detectSessionTimeoutErrorPage } = loadPageEnhancerHelpers();
  const baseLoc = { origin: "https://ksmapy.kokugakuin.ac.jp", pathname: "/uprx/up/pk/pky001/Pky00102.xhtml", search: "" };

  // 1. 長時間放置タイムアウト Error Page -> true
  assert.equal(detectSessionTimeoutErrorPage(makeFakeDoc({
    title: "Error Page",
    bodyText: "長時間操作が行われなかったため、タイムアウトしました。再度ログインし直して下さい。",
    ids: { errForm: { innerText: "長時間操作が行われなかったため、タイムアウトしました。再度ログインし直して下さい。" } }
  }), baseLoc), true);

  // 2. ナビシェル無しの「ログインし直して下さい」単独エラーページ -> true
  assert.equal(detectSessionTimeoutErrorPage(makeFakeDoc({
    title: "エラー",
    bodyText: "エラーが発生しました。ログインし直して下さい。"
  }), baseLoc), true);

  // 3. 複数タブ・別画面操作競合エラー -> false (元タブのセッション破壊防止)
  assert.equal(detectSessionTimeoutErrorPage(makeFakeDoc({
    title: "Error Page",
    bodyText: "別の画面で操作されたため処理を継続できません。ログインし直してください。",
    ids: { errForm: { innerText: "別の画面で操作されたため処理を継続できません。ログインし直してください。" } }
  }), baseLoc), false);

  // 4. 定期メンテナンス / サービス停止画面 -> false
  assert.equal(detectSessionTimeoutErrorPage(makeFakeDoc({
    title: "Error Page",
    bodyText: "毎日 2:00〜5:00 はサービス停止となります。時間をおいて再度ログインしてください。"
  }), baseLoc), false);

  // 5. 通常ログイン済み画面の本文（掲示など）にタイムアウト語句がある場合 -> false
  assert.equal(detectSessionTimeoutErrorPage(makeFakeDoc({
    title: "K-SMAPYⅡ",
    bodyText: "長時間放置するとタイムアウトします。再度ログインしてください。",
    ids: { portalSupport: {}, menuForm: {} }
  }), baseLoc), false);

  // 6. ログイン画面 (#loginForm または Pky00101.xhtml) -> false
  assert.equal(detectSessionTimeoutErrorPage(makeFakeDoc({
    title: "ログイン",
    bodyText: "セッションが切れました。再度ログインしてください。",
    ids: { loginForm: {} }
  }), baseLoc), false);
  assert.equal(detectSessionTimeoutErrorPage(makeFakeDoc({
    title: "Error Page",
    bodyText: "タイムアウトしました。ログインし直して下さい。"
  }), { ...baseLoc, pathname: "/uprx/up/pk/pky001/Pky00101.xhtml" }), false);

  // 7. ゲスト画面 -> false
  assert.equal(detectSessionTimeoutErrorPage(makeFakeDoc({
    title: "Error Page",
    bodyText: "タイムアウトしました。ログインし直して下さい。"
  }), { ...baseLoc, search: "?guestlogin=Kmh006" }), false);
});

test("pageEnhancer.resolveLoginReturnUrl: 同一オリジンのログイン入口リンクを優先し、外部URLやモバイルSSOは拒否する", () => {
  const { resolveLoginReturnUrl } = loadPageEnhancerHelpers();
  const baseLoc = { origin: "https://ksmapy.kokugakuin.ac.jp", pathname: "/uprx/up/pk/pky001/Pky00102.xhtml", search: "" };

  // 外部ドメインやモバイルSSOは無視し、同一オリジンの PC ログインリンクを選ぶ
  const docWithLinks = makeFakeDoc({
    anchors: [
      { getAttribute: () => "https://evil.example.com/uprx/up/pk/pky001/Pky00101.xhtml" },
      { getAttribute: () => "/uprx/MobileShibbolethAuthServlet" },
      { getAttribute: () => "/uprx/ShibbolethAuthServlet" }
    ]
  });
  assert.equal(
    resolveLoginReturnUrl(docWithLinks, baseLoc),
    "https://ksmapy.kokugakuin.ac.jp/uprx/ShibbolethAuthServlet"
  );

  // 該当リンクが無い場合は既定のログイン入口 Pky00101.xhtml へフォールバック
  const docNoLinks = makeFakeDoc({
    anchors: [{ getAttribute: () => "javascript:void(0)" }, { getAttribute: () => "#top" }]
  });
  assert.equal(
    resolveLoginReturnUrl(docNoLinks, baseLoc),
    "https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pky001/Pky00101.xhtml"
  );
});
