// レビュー Must 修正の回帰テスト (タイマー早期停止 / keepalive単一タブ / 確認Promise / 読取エラー保護)。
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(root, "..");
const readSrc = (rel) => fs.readFileSync(path.join(repoRoot, rel), "utf8");

test("タイマー停止: snapshotに stopQuestionnaireTimer が保存され document_start で早期停止要求が出る", () => {
  const localStore = new Map([
    ["unipa.early.settings", JSON.stringify({ extensionEnabled: true, stopQuestionnaireTimer: true })]
  ]);
  const dispatched = [];
  const attrs = new Map();
  const intervalFns = [];
  const documentElement = {
    dataset: {},
    classList: { add() {}, remove() {} },
    style: { setProperty() {}, removeProperty() {} },
    setAttribute(k, v) { attrs.set(k, v); },
    getAttribute(k) { return attrs.get(k) || null; },
    appendChild() {}
  };
  const sandbox = {
    Set, Map, Array, Object, String, Number, Boolean, RegExp, JSON, Math, Date, URL, URLSearchParams,
    Event,
    setTimeout: () => 1,
    clearTimeout: () => {},
    setInterval: (fn) => { intervalFns.push(fn); return intervalFns.length; },
    clearInterval: () => {},
    MutationObserver: class { observe() {} disconnect() {} },
    localStorage: {
      getItem: (k) => (localStore.has(k) ? localStore.get(k) : null),
      setItem: (k, v) => localStore.set(k, String(v)),
      removeItem: (k) => localStore.delete(k)
    },
    sessionStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {}
    },
    chrome: { storage: { local: { get: (_keys, _cb) => {} } } },
    document: {
      documentElement,
      head: null,
      dataset: {},
      readyState: "loading",
      cookie: "",
      getElementById: () => null,
      createElement: () => ({}),
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {},
      dispatchEvent: (evt) => { dispatched.push(evt.type); return true; }
    },
    UnipaExt: {}
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readSrc("src/content/early_ux.js"), sandbox, { filename: "early_ux.js" });

  const earlyUx = sandbox.UnipaExt.earlyUx;
  assert.equal(earlyUx.readSnapshot().stopQuestionnaireTimer, true, "snapshotに stopQuestionnaireTimer が残ること");
  const reqAttr = attrs.get("data-unipa-timer-request") || "";
  const req = JSON.parse(reqAttr || "{}");
  assert.equal(dispatched.includes("unipa-ui-helper:timer-request"), true, "document_startでタイマー停止要求がdispatchされること");
  assert.equal(req.action, "stop", "要求は stop アクションであること");
});

function loadServiceWorkerForKeepalive(tabs) {
  let onAlarmHandler = null;
  const sentMessages = [];
  globalThis.self = globalThis;
  globalThis.importScripts = () => {};
  globalThis.UnipaExt = {};
  globalThis.chrome = {
    storage: {
      local: {
        get: async (keys) => ({}),
        set: async () => {},
        remove: async () => {}
      },
      session: {
        get: async () => ({}),
        set: async () => {},
        remove: async () => {}
      },
      onChanged: { addListener: () => {} }
    },
    runtime: {
      getManifest: () => ({ version: "2.5.2" }),
      getURL: (p) => `chrome-extension://test/${p}`,
      onInstalled: { addListener: () => {} },
      onStartup: { addListener: () => {} },
      onMessage: { addListener: () => {} }
    },
    alarms: {
      create: async () => {},
      clear: async () => {},
      get: async () => ({ name: "unipa.keepalive.safe", periodInMinutes: 4 }),
      onAlarm: { addListener: (fn) => { onAlarmHandler = fn; } }
    },
    action: { setIcon: async () => {}, setTitle: async () => {} },
    tabs: {
      query: async () => tabs,
      sendMessage: async (tabId, message) => { sentMessages.push({ tabId, message }); return { ok: true }; }
    },
    downloads: { onDeterminingFilename: { addListener: () => {} } }
  };
  for (const rel of [
    "src/shared/constants.js",
    "src/shared/storage.js",
    "src/shared/utils.js",
    "src/shared/license.js",
    "src/background/service_worker.js"
  ]) {
    new Function(readSrc(rel))();
  }
  return {
    sentMessages,
    fireAlarm: async () => { onAlarmHandler({ name: "unipa.keepalive.safe" }); }
  };
}

const unipaTab = (id, active) => ({
  id,
  active,
  status: "complete",
  discarded: false,
  url: "https://ksmapy.kokugakuin.ac.jp/uprx/up/bs/top"
});

test("keepalive: ポータル複数タブ時はpingしない (単一タブ原則)", async () => {
  const multi = loadServiceWorkerForKeepalive([unipaTab(1, true), unipaTab(2, false)]);
  multiFire: {
    multi.fireAlarm();
    await new Promise((r) => setTimeout(r, 300));
  }
  assert.equal(multi.sentMessages.length, 0, "複数タブ時は keepalivePing を送らないこと");

  const single = loadServiceWorkerForKeepalive([unipaTab(1, true)]);
  single.fireAlarm();
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(single.sentMessages.length, 1, "単一タブ時は keepalivePing を送ること");
});

function makeFakeElement(tag) {
  const listeners = new Map();
  const el = {
    tagName: String(tag || "div").toUpperCase(),
    children: [],
    dataset: {},
    className: "",
    textContent: "",
    id: "",
    removed: false,
    listeners,
    setAttribute() {},
    getAttribute: () => null,
    append(...nodes) { el.children.push(...nodes); },
    appendChild(node) { el.children.push(node); return node; },
    addEventListener(type, fn) { listeners.set(type, fn); },
    remove() { el.removed = true; },
    focus() {},
    click() { listeners.get("click")?.(); }
  };
  return el;
}

test("自動提出確認: 確認中に stop() されてもPromiseがfalseに解決する (inFlight詰まり防止)", async () => {
  const registry = new Map();
  const sessionStore = new Map();
  const documentElement = { dataset: {}, classList: { add() {}, remove() {} } };
  const sandbox = {
    Set, Map, Array, Object, String, Number, Boolean, RegExp, JSON, Math, Date, URL, URLSearchParams,
    setTimeout: () => 1,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    sessionStorage: {
      getItem: (k) => (sessionStore.has(k) ? sessionStore.get(k) : null),
      setItem: (k, v) => sessionStore.set(k, String(v)),
      removeItem: (k) => sessionStore.delete(k)
    },
    location: {
      pathname: "/uprx/up/jg/jga001/Jga00101.xhtml",
      search: "",
      origin: "https://ksmapy.kokugakuin.ac.jp",
      href: "https://ksmapy.kokugakuin.ac.jp/uprx/up/jg/jga001/Jga00101.xhtml"
    },
    document: {
      documentElement,
      title: "課題",
      body: { innerText: "", textContent: "", appendChild(el) { if (el.id) registry.set(el.id, el); } },
      getElementById: (id) => registry.get(id) || null,
      createElement: (tag) => {
        const el = makeFakeElement(tag);
        Object.defineProperty(el, "id", {
          get() { return el._id || ""; },
          set(v) { el._id = v; if (v) registry.set(v, el); }
        });
        return el;
      },
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => true
    },
    getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1", position: "static" }),
    UnipaExt: {
      utils: { sleep: async () => {}, isJstMaintenanceWindow: () => false, debugLog: () => {} },
      storage: { read: async () => ({}), write: async () => {} },
      pageContext: { detectPageType: () => "assignment" },
      loginSessionHelper: { detectSessionTimeoutErrorPage: () => false }
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readSrc("src/content/outage_drafts.js"), sandbox, { filename: "outage_drafts.js" });

  const mod = sandbox.UnipaExt.outageDrafts;
  const pending = mod._helpers.confirmAutoSubmit({ title: "テスト課題" });
  mod.stop();
  const settled = await Promise.race([
    pending.then((v) => ({ resolved: true, value: v })),
    new Promise((r) => setTimeout(() => r({ resolved: false }), 200))
  ]);
  assert.equal(settled.resolved, true, "stop() 後も確認Promiseが解決しない (flushQueueが詰まる)");
  assert.equal(settled.value, false, "stop() による解決値は false (提出しない) であること");
});

test("自動提出確認: 「提出する」でtrue、「あとで手動提出」でfalseに解決する", async () => {
  const registry = new Map();
  const created = [];
  const sessionStore = new Map();
  const sandbox = {
    Set, Map, Array, Object, String, Number, Boolean, RegExp, JSON, Math, Date, URL, URLSearchParams,
    setTimeout: () => 1,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    sessionStorage: {
      getItem: (k) => (sessionStore.has(k) ? sessionStore.get(k) : null),
      setItem: (k, v) => sessionStore.set(k, String(v)),
      removeItem: (k) => sessionStore.delete(k)
    },
    location: {
      pathname: "/uprx/up/jg/jga001/Jga00101.xhtml",
      search: "",
      origin: "https://ksmapy.kokugakuin.ac.jp",
      href: "https://ksmapy.kokugakuin.ac.jp/uprx/up/jg/jga001/Jga00101.xhtml"
    },
    document: {
      documentElement: { dataset: {} },
      title: "課題",
      body: { innerText: "", textContent: "", appendChild(el) { if (el.id) registry.set(el.id, el); } },
      getElementById: (id) => registry.get(id) || null,
      createElement: (tag) => {
        const el = makeFakeElement(tag);
        created.push(el);
        Object.defineProperty(el, "id", {
          get() { return el._id || ""; },
          set(v) { el._id = v; if (v) registry.set(v, el); }
        });
        return el;
      },
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => true
    },
    getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1", position: "static" }),
    UnipaExt: {
      utils: { sleep: async () => {}, isJstMaintenanceWindow: () => false, debugLog: () => {} },
      storage: { read: async () => ({}), write: async () => {} },
      pageContext: { detectPageType: () => "assignment" },
      loginSessionHelper: { detectSessionTimeoutErrorPage: () => false }
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readSrc("src/content/outage_drafts.js"), sandbox, { filename: "outage_drafts.js" });

  const confirmAutoSubmit = sandbox.UnipaExt.outageDrafts._helpers.confirmAutoSubmit;
  const findBtn = (text) => created.find((el) => el.tagName === "BUTTON" && el.textContent === text);

  const okPromise = confirmAutoSubmit({ title: "課題A" });
  findBtn("提出する")?.click();
  assert.equal(await okPromise, true, "「提出する」で true に解決すること");

  const cancelPromise = confirmAutoSubmit({ title: "課題B" });
  findBtn("あとで手動提出")?.click();
  assert.equal(await cancelPromise, false, "「あとで手動提出」で false に解決すること");

  // done() 後に stop() しても解決済みPromiseの値は変わらないこと
  sandbox.UnipaExt.outageDrafts.stop();
  assert.equal(await okPromise, true, "stop() 後も既解決の値は保持されること");
});

const fakeTextarea = (value) => ({
  nodeType: 1,
  tagName: "TEXTAREA",
  id: "answer1",
  name: "",
  value,
  disabled: false,
  readOnly: false,
  matches: () => false,
  getAttribute: () => null,
  classList: { contains: () => false },
  closest: () => null,
  addEventListener: () => {},
  removeEventListener: () => {}
});

test("autosave: storage読取失敗時は下書きmapを書き戻さない (他ページの下書きを消さない)", async () => {
  const writes = [];
  const field = fakeTextarea("下書きテキスト");
  const sandbox = {
    Set, Map, Array, Object, String, Number, Boolean, RegExp, JSON, Math, Date, URL, URLSearchParams,
    Event,
    setTimeout: () => 1,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    MutationObserver: class { observe() {} disconnect() {} },
    addEventListener: () => {},
    removeEventListener: () => {},
    location: { pathname: "/uprx/up/jg/jga001/Jga00101.xhtml", search: "" },
    document: {
      documentElement: { dataset: {} },
      querySelector: () => null,
      querySelectorAll: (sel) => (String(sel).includes("textarea") ? [field] : []),
      getElementById: () => null,
      createElement: (tag) => makeFakeElement(tag),
      addEventListener: () => {},
      removeEventListener: () => {}
    },
    UnipaExt: {
      constants: { storageKeys: { autosaveEntries: "unipa.autosave.entries" } },
      utils: {
        getObserveBodyRoot: () => null,
        normalizeText: (v) => String(v || "").trim(),
        isJstMaintenanceWindow: () => false
      },
      pageContext: { detectPageType: () => "assignment" },
      storage: {
        read: async () => { throw new Error("read failed"); },
        write: async (items) => { writes.push(items); }
      }
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.top = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readSrc("src/content/autosave.js"), sandbox, { filename: "autosave.js" });

  const autoSave = sandbox.UnipaExt.autoSave;
  autoSave.start({});
  await autoSave.saveLocalDraftNow();
  assert.equal(writes.length, 0, "読取失敗時に storage.write (全体map上書き) が呼ばれないこと");
});

test("outage下書き: storage読取失敗時はキューを書き戻さない", async () => {
  const writes = [];
  const sessionStore = new Map([["unipa.outage.failedAt", String(Date.now())]]);
  const field = fakeTextarea("復旧後の本文");
  const sandbox = {
    Set, Map, Array, Object, String, Number, Boolean, RegExp, JSON, Math, Date, URL, URLSearchParams,
    Event,
    setTimeout: () => 1,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    sessionStorage: {
      getItem: (k) => (sessionStore.has(k) ? sessionStore.get(k) : null),
      setItem: (k, v) => sessionStore.set(k, String(v)),
      removeItem: (k) => sessionStore.delete(k)
    },
    location: {
      pathname: "/uprx/up/jg/jga001/Jga00101.xhtml",
      search: "",
      origin: "https://ksmapy.kokugakuin.ac.jp",
      href: "https://ksmapy.kokugakuin.ac.jp/uprx/up/jg/jga001/Jga00101.xhtml"
    },
    document: {
      documentElement: { dataset: {} },
      title: "課題",
      body: { innerText: "", textContent: "", appendChild() {} },
      querySelector: () => null,
      querySelectorAll: (sel) => (String(sel).includes("textarea") ? [field] : []),
      getElementById: () => null,
      createElement: (tag) => makeFakeElement(tag),
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => true
    },
    getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1", position: "static" }),
    UnipaExt: {
      utils: { sleep: async () => {}, isJstMaintenanceWindow: () => false, debugLog: () => {} },
      storage: {
        read: async () => { throw new Error("read failed"); },
        write: async (items) => { writes.push(items); }
      },
      pageContext: { detectPageType: () => "assignment" },
      loginSessionHelper: { detectSessionTimeoutErrorPage: () => false }
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.top = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readSrc("src/content/outage_drafts.js"), sandbox, { filename: "outage_drafts.js" });

  const mod = sandbox.UnipaExt.outageDrafts;
  mod.start({});
  await mod._helpers.saveDraft();
  assert.equal(writes.length, 0, "読取失敗時に storage.write (キュー全体上書き) が呼ばれないこと");
});

test("シラバスcache: storage読取失敗時は空mapでなく null を返す", async () => {
  const sandbox = {
    Set, Map, Array, Object, String, Number, Boolean, RegExp, JSON, Math, Date, URL, URLSearchParams,
    setTimeout: () => 1,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    UnipaExt: {
      constants: { storageKeys: { syllabusTexts: "unipa.syllabus.texts" } },
      utils: { sleep: async () => {} },
      storage: { read: async () => { throw new Error("read failed"); }, write: async () => {} }
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readSrc("src/content/syllabus_refine.js"), sandbox, { filename: "syllabus_refine.js" });

  const helpers = sandbox.UnipaExt.syllabusRefine._helpers;
  assert.equal(await helpers.readCache(), null, "読取失敗時は {} でなく null (呼出側が書込みを止められること)");
});

test("popup: サブポータル説明は左側のインフォメーション・リンク欄と表記する", () => {
  const html = readSrc("src/popup/popup.html");
  assert.equal(html.includes("左側のインフォメーション・リンク欄を表示します"), true, "左側表記であること");
  assert.equal(html.includes("右側のインフォメーション・リンク欄"), false, "右側表記が残っていないこと");
});

test("Proプレビュー: 再トリガーしても残り時間が延長されない (30秒上限の固定)", () => {
  let fakeNow = 1_000_000;
  class FakeDate extends Date {
    static now() { return fakeNow; }
  }
  const timeouts = [];
  const sandbox = {
    Set, Map, Array, Object, String, Number, Boolean, RegExp, JSON, Math, URL, URLSearchParams,
    Date: FakeDate,
    Event,
    setTimeout: (fn, ms) => { timeouts.push({ fn, ms }); return timeouts.length; },
    clearTimeout: () => {},
    setInterval: () => 99,
    clearInterval: () => {},
    chrome: {
      runtime: { onMessage: { addListener: () => {} }, sendMessage: async () => null },
      storage: { onChanged: { addListener: () => {} }, local: { get: async () => ({}) } }
    },
    document: {
      readyState: "loading",
      documentElement: { dataset: {}, classList: { toggle() {}, add() {}, remove() {} }, style: { setProperty() {}, removeProperty() {} } },
      body: { appendChild() {}, append() {} },
      getElementById: () => null,
      createElement: () => ({
        dataset: {}, className: "", textContent: "",
        setAttribute() {}, addEventListener() {}, append() {},
        querySelector: () => ({ textContent: "" }),
        remove() {}
      }),
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {},
      removeEventListener: () => {}
    },
    location: { pathname: "/uprx/", search: "", href: "https://ksmapy.kokugakuin.ac.jp/uprx/" },
    UnipaExt: {
      constants: {
        messages: { proPreview: "UNIPA_PRO_PREVIEW", proPreviewStopped: "UNIPA_PRO_PREVIEW_STOPPED" },
        storageKeys: { licenseState: "ksmappyon.license.state", settings: "unipa.settings", customBgImage: "unipa.custom.bg-image", updateNotice: "ksmappyon.update.notice" }
      },
      storage: { getSettings: async () => ({}), sendMessage: async () => null },
      selectors: { isLikelyUnipaPage: () => true }
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.top = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readSrc("src/shared/license.js"), sandbox, { filename: "license.js" });
  // Proビルド相当のconfigを注入する (getFeatureAccessのconfig引数経由)
  const license = sandbox.UnipaExt.license;
  const proConfig = {
    provider: "booth_worker",
    proFeatures: [license.PRO_FEATURE_IDS.customTheme, license.PRO_FEATURE_IDS.customBg, license.PRO_FEATURE_IDS.dashboard],
    cacheGraceMs: 7 * 24 * 60 * 60 * 1000
  };
  const origAccess = license.getFeatureAccess;
  license.getFeatureAccess = (record, now) => origAccess(record, now, proConfig);
  vm.runInContext(readSrc("src/content/main.js"), sandbox, { filename: "main.js" });

  const preview = sandbox.UnipaExt.proPreview;
  preview.start(["customTheme"], { durationMs: 30000 });
  const first = preview.getState();
  assert.equal(first.active, true);
  assert.equal(first.expiresAt, fakeNow + 30000, "初回開始で30秒に設定されること");

  fakeNow += 20000;
  preview.start(["customTheme"], { durationMs: 30000 });
  const second = preview.getState();
  assert.equal(second.expiresAt, first.expiresAt, "再トリガーで期限が延長されないこと");
  assert.equal(second.remainingSec, 10, "残り時間が減少したままであること");
});

test("データ消去の確認文言は下書き等も削除されることを明示する", () => {
  const popup = readSrc("src/popup/popup.js");
  assert.equal(popup.includes("下書き・背景画像は残ります"), false, "「下書きは残る」旨の誤文言が無いこと");
  assert.equal(popup.includes("下書き・提出済み記録・科目対応表も削除されます"), true, "削除対象に下書き等が明記されていること");
});
