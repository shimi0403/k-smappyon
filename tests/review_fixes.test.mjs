// レビュー Must 修正の回帰テスト (タイマー停止廃止・コピペ維持 / keepalive単一タブ / 確認Promise / 読取エラー保護)。
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(root, "..");
const readSrc = (rel) => fs.readFileSync(path.join(repoRoot, rel), "utf8");

test("タイマー停止機能は完全削除され、コピペ機能は維持されている", () => {
  assert.equal(fs.existsSync(path.join(repoRoot, "src/content/questionnaire_timer.js")), false, "questionnaire_timer.js が削除されていること");
  const manifestText = readSrc("manifest.json");
  const constantsSrc = readSrc("src/shared/constants.js");
  const popupHtml = readSrc("src/popup/popup.html");
  const featuresSrc = readSrc("src/features/features.js");
  const earlyUxSrc = readSrc("src/content/early_ux.js");
  const pageBridgeSrc = readSrc("src/content/page_bridge.js");
  const mainSrc = readSrc("src/content/main.js");
  const cssAll = [
    readSrc("src/content/css/app.css"),
    readSrc("src/content/css/theme.css"),
    readSrc("src/content/css/dark_site.css")
  ].join("\n");

  for (const [name, text] of [
    ["manifest.json", manifestText],
    ["constants.js", constantsSrc],
    ["popup.html", popupHtml],
    ["features.js", featuresSrc],
    ["early_ux.js", earlyUxSrc],
    ["page_bridge.js", pageBridgeSrc],
    ["main.js", mainSrc]
  ]) {
    assert.equal(text.includes("stopQuestionnaireTimer"), false, `${name} に stopQuestionnaireTimer が残っていないこと`);
    assert.equal(text.includes("questionnaire_timer"), false, `${name} に questionnaire_timer が残っていないこと`);
  }
  assert.equal(earlyUxSrc.includes("timer-request"), false, "early_ux.js に timer-request が残っていないこと");
  assert.equal(pageBridgeSrc.includes("neutralizeAnswerTimer"), false, "page_bridge.js に neutralizeAnswerTimer が残っていないこと");
  assert.equal(pageBridgeSrc.includes("installSubmitAnsTrap"), false, "page_bridge.js に installSubmitAnsTrap が残っていないこと");
  assert.equal(mainSrc.includes("questionnaireTimer"), false, "main.js に questionnaireTimer 参照が残っていないこと");
  assert.equal(cssAll.includes(".unipa-timer-chip"), false, "CSS に .unipa-timer-chip が残っていないこと");

  assert.match(constantsSrc, /allowTestCopyPasteEnabled/, "constants.js にコピペ設定が維持されていること");
  assert.match(popupHtml, /id="allowTestCopyPasteEnabled"/, "popup.html にコピペ設定が維持されていること");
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
    "src/shared/license_gate.js",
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

test("outage下書き: 自動提出ロジック (flushQueue / confirmAutoSubmit) は廃止されている", () => {
  const src = readSrc("src/content/outage_drafts.js");
  assert.equal(src.includes("flushQueue"), false, "flushQueue が残っていないこと");
  assert.equal(src.includes("confirmAutoSubmit"), false, "confirmAutoSubmit が残っていないこと");
  assert.equal(src.includes("waitForSubmitResult"), false, "waitForSubmitResult が残っていないこと");
  assert.equal(src.includes("installFailureHook"), false, "installFailureHook が残っていないこと");
});

test("シラバス通知音廃止・document_start課金分離ガード", () => {
  const constantsSrc = readSrc("src/shared/constants.js");
  const popupHtml = readSrc("src/popup/popup.html");
  const syllabusSrc = readSrc("src/content/syllabus_refine.js");
  const manifest = JSON.parse(readSrc("manifest.json"));

  assert.equal(constantsSrc.includes("syllabusSearchSoundEnabled"), false, "constants.js から通知音設定が削除されていること");
  assert.equal(popupHtml.includes("syllabusSearchSoundEnabled"), false, "popup.html から通知音設定が削除されていること");
  assert.equal(syllabusSrc.includes("playChime"), false, "syllabus_refine.js からチャイム処理が削除されていること");

  const docStartJs = manifest.content_scripts.find((cs) => cs.run_at === "document_start" && cs.js && cs.world !== "MAIN")?.js || [];
  assert.equal(docStartJs.includes("src/shared/license_gate.js"), true, "document_start で license_gate.js を読み込むこと");
  assert.equal(docStartJs.includes("src/shared/license.js"), false, "document_start で license.js を読み込まないこと");
  assert.match(popupHtml, /id="allowTestCopyPasteEnabled"/, "コピペ機能は維持されていること");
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
  await mod._helpers.saveMaintenanceDraft({ itemId: "k1", type: "課題", title: "テスト課題" }, -1, "下書き本文");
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
  assert.equal(html.includes("左側のインフォメーション・リンク欄"), true, "左側表記であること");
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
  vm.runInContext(readSrc("src/shared/license_gate.js"), sandbox, { filename: "license_gate.js" });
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

test("時間割の科目名抽出: .colHyoka の評価方法リンクを除外して .jugyo-info の科目名を返す", () => {
  const sandbox = { UnipaExt: { utils: { normalizeText: (v) => String(v || "").replace(/[\s　]+/g, " ").trim() } } };
  vm.createContext(sandbox);
  vm.runInContext(readSrc("src/content/course_coloring.js"), sandbox, { filename: "course_coloring.js" });

  const hyokaLink = { textContent: "期間内試験", closest: (s) => s === ".colHyoka" ? {} : null };
  const infoNode = {
    textContent: "メディア論\n三谷 文栄\n遠隔授業／渋谷\n5468\n2単位",
    innerText: "メディア論\n三谷 文栄\n遠隔授業／渋谷\n5468\n2単位",
    querySelector: () => null
  };
  const cell = {
    closest: () => null,
    querySelector: (s) => (s === ".jugyo-info" ? infoNode : hyokaLink)
  };
  assert.equal(sandbox.UnipaExt.courseColoring.extractTimetableCourseName(cell), "メディア論");

  // .jugyo-info 無しでも「期間内試験」「リポート」「平常点」は科目名として拾わない
  const fallbackCell = {
    closest: () => null,
    querySelector: (s) => (s === ".jugyo-info" ? null : { textContent: "リポート", closest: () => null }),
    innerText: "リポート\n西洋政治思想史Ｂ\n越智 秀明"
  };
  assert.equal(sandbox.UnipaExt.courseColoring.extractTimetableCourseName(fallbackCell), "西洋政治思想史Ｂ");
});

test("実機監査UI修正ガード: スライダー・スポットライト・Darkアクティブボタン・トースト・コントラスト・時間割セル", () => {
  const appCss = readSrc("src/content/css/app.css");
  const darkCss = readSrc("src/content/css/dark_site.css");
  const themeCss = readSrc("src/content/css/theme.css");
  const headerBtn = readSrc("src/content/header_button.js");

  assert.match(appCss, /\.unipa-official-slider input\[type="range"\][\s\S]*?min-width:\s*0\s*!important/);
  assert.match(appCss, /\.unipa-settings-spotlight__ring[\s\S]*?box-sizing:\s*border-box\s*!important/);
  assert.match(headerBtn, /const pad = 2;/);
  assert.match(appCss, /#portalSupport \.ui-tabs-nav > li > a[\s\S]*?padding:\s*5px 10px\s*!important/);
  assert.match(appCss, /\.unipa-course-colored--cell > \.jugyo-info/);

  assert.match(darkCss, /table td:not\(\.unipa-course-colored--cell\)/);
  assert.match(darkCss, /td\.unipa-course-colored--cell[\s\S]*?background-color:\s*color-mix/);
  assert.match(darkCss, /#unipa-official-theme-settings :is\(\.unipa-official-seg \.ui-button, \.unipa-official-preset\)\.ui-state-active/);
  assert.match(darkCss, /#unipa-cleanup-toast[\s\S]*?var\(--unipa-surface-high\)/);
  assert.match(darkCss, /p\.staBlue[\s\S]*?#1e5f99/);
  assert.match(darkCss, /span\.sign\.signAccepting[\s\S]*?#1b6e35/);
  assert.match(darkCss, /\.ui-progressbar \.ui-progressbar-label/);

  assert.match(themeCss, /h3\.ui-accordion-header[\s\S]*?#9a3f00/);
  assert.match(themeCss, /span\.syuketsuKbnMark[\s\S]*?#595959/);
  assert.match(themeCss, /\.ui-progressbar \.ui-progressbar-label[\s\S]*?#0f172a/);
});

test("時間割のオンデマンド色分け: 単位修得状況表を除外しオンデマンド一覧のみ着色する", () => {
  const colored = [];
  const makeTable = (headerTexts, rowCellTexts) => {
    const ths = headerTexts.map((t) => ({ textContent: t }));
    const rows = rowCellTexts.map((cells) => {
      const tds = cells.map((t) => ({
        tagName: "TD",
        textContent: t,
        innerText: t,
        closest: () => null,
        querySelector: () => null,
        classList: { contains: () => false }
      }));
      return { children: tds, dataset: {}, querySelector: (s) => (s === "td" ? tds[0] : null) };
    });
    return {
      closest: () => null,
      querySelector: () => null,
      querySelectorAll: (s) => {
        if (s.includes("th")) return ths;
        if (s.includes("tr")) return rows;
        return [];
      }
    };
  };

  const ondemandTable = makeTable(
    ["授業科目", "教員氏名", "教室", "キャンパス", "単位数", "評価方法"],
    [["法と社会参加", "担当A", "遠隔授業", "渋谷", "2", "リポート"]]
  );
  const creditTable = makeTable(
    ["科目分類", "卒業要件単位数", "修得済単位", "履修中単位", "合計単位"],
    [["【合計】", "124", "60", "24", "84"], ["共通", "36", "30", "0", "30"]]
  );

  const sandbox = {
    Set, Map, Array, Object, String, Number, Boolean, RegExp,
    document: {
      documentElement: { dataset: { unipaPage: "timetable" } },
      getElementById: () => null,
      querySelector: (s) => (s.includes("zoneTimetable") ? {} : null),
      querySelectorAll: (s) => {
        if (s.includes("#funcContent table")) return [ondemandTable, creditTable];
        return [];
      }
    },
    UnipaExt: {
      utils: { normalizeText: (v) => String(v || "").replace(/[\s　]+/g, " ").trim() },
      pageContext: { detectPageType: () => "timetable" },
      courseColors: {
        applyCourseColor: (target, name, opts) => colored.push({ name, variant: opts?.variant }),
        clearCourseColor: () => {}
      }
    }
  };
  vm.createContext(sandbox);
  vm.runInContext(readSrc("src/content/course_coloring.js"), sandbox, { filename: "course_coloring.js" });

  sandbox.UnipaExt.courseColoring.apply({ extensionEnabled: true, courseColorCodingEnabled: true });
  assert.deepEqual(colored, [{ name: "法と社会参加", variant: "row" }]);
  assert.equal(creditTable.querySelectorAll("tr")[0].dataset.unipaTimetableCourse, undefined);
  assert.equal(ondemandTable.querySelectorAll("tr")[0].dataset.unipaTimetableCourse, "法と社会参加");
});

test("autosave.getDraftPageKey: FuncId優先で遅延URLに影響されず別課題を分離する", () => {
  const makeEnv = ({ pathname, header, course, itemTitle }) => {
    const titleRow = itemTitle
      ? {
          querySelector: (s) => (
            s === "th, td:first-child" ? { textContent: "課題名" } :
              s === "td:nth-child(2)" ? { textContent: itemTitle } : null
          )
        }
      : null;
    const sandbox = {
      Set, Map, Array, Object, String, Number, Boolean, RegExp, JSON, Math, Date, URL, URLSearchParams, Event,
      setTimeout: () => 1, clearTimeout: () => {}, setInterval: () => 1, clearInterval: () => {},
      MutationObserver: class { observe() {} disconnect() {} },
      addEventListener: () => {}, removeEventListener: () => {},
      location: { pathname, search: "" },
      document: {
        documentElement: { dataset: {} },
        querySelector: (s) => {
          if (s === "#funcHeader") return { textContent: header };
          if (s.includes("cpTgtName")) return { textContent: course };
          return null;
        },
        querySelectorAll: (s) => (s.includes("singleTable tr") && titleRow ? [titleRow] : []),
        getElementById: () => null,
        createElement: (tag) => makeFakeElement(tag),
        addEventListener: () => {}, removeEventListener: () => {}
      },
      UnipaExt: {
        constants: { storageKeys: { autosaveEntries: "unipa.autosave.entries" } },
        selectors: { DOM: { assignmentAccordion: "[id*='kdiTstAccordion']", courseTopArea: ".cpTopArea .cpTgtName" } },
        utils: { normalizeText: (v) => String(v || "").replace(/[\s　]+/g, " ").trim() },
        pageContext: { detectPageType: () => "assignment" },
        storage: { read: async () => ({}), write: async () => {} }
      }
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    sandbox.top = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(readSrc("src/content/autosave.js"), sandbox, { filename: "autosave.js" });
    return sandbox.UnipaExt.autoSave.getDraftPageKey();
  };

  const fromDashboard = makeEnv({
    pathname: "/uprx/up/bs/bsa001/Bsa00101.xhtml",
    header: "課題提出 [Jga005]",
    course: "4370 法と社会参加",
    itemTitle: "期末リポートA"
  });
  const fromMaterials = makeEnv({
    pathname: "/uprx/up/jg/jga023/Jga02301.xhtml",
    header: "課題提出 [Jga005]",
    course: "4370 法と社会参加",
    itemTitle: "期末リポートA"
  });
  const otherTask = makeEnv({
    pathname: "/uprx/up/jg/jga023/Jga02301.xhtml",
    header: "課題提出 [Jga005]",
    course: "4370 法と社会参加",
    itemTitle: "期末リポートB"
  });

  assert.equal(fromDashboard, fromMaterials, "遷移元pathnameが異なってもFuncId・科目・課題名が同じなら同一キー");
  assert.notEqual(fromMaterials, otherTask, "同科目内でも課題名が違えば別キー");
});

test("submission_handler: 本番課題詳細DOMでコピーボタンとバーを生成する", () => {
  const byId = new Map();
  const inserted = [];
  const makeNode = (tag) => {
    const el = makeFakeElement(tag);
    Object.defineProperty(el, "id", {
      get() { return el._id || ""; },
      set(v) { el._id = v; if (v) byId.set(v, el); }
    });
    el.appendChild = (c) => { el.children.push(c); return c; };
    el.insertAdjacentElement = (pos, node) => { inserted.push({ pos, node }); };
    el.remove = () => { if (el._id) byId.delete(el._id); };
    return el;
  };
  const detailTable = makeNode("table");
  detailTable.parentElement = makeNode("div");

  const sandbox = {
    Set, Map, Array, Object, String, Number, Boolean, RegExp, JSON, Promise,
    setTimeout: () => 1, clearTimeout: () => {},
    document: {
      getElementById: (id) => byId.get(id) || null,
      createElement: makeNode,
      querySelector: (s) => (s.includes("singleTable") ? detailTable : null),
      querySelectorAll: () => []
    },
    UnipaExt: {
      constants: { storageKeys: { submittedCache: "unipa.submitted.cache", revertedTasks: "unipa.reverted.tasks" } },
      selectors: { DOM: { assignmentAccordion: "[id*='kdiTstAccordion']" } },
      pageContext: { detectPageType: () => "assignment" },
      scanner: { scanAssignmentDetailPage: () => null, makeId: () => "id1" },
      storage: { read: async () => ({}), write: async () => {} },
      utils: { debugLog: () => {} }
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readSrc("src/content/dashboard/submission_handler.js"), sandbox, { filename: "submission_handler.js" });

  sandbox.UnipaExt.submissionHandler.injectAssignmentCopyButton();
  assert.equal(byId.has("unipa-assignment-copy-bar"), true, "コピーバーが生成されること");
  assert.equal(byId.has("unipa-copy-assignment-btn"), true, "コピーボタンが生成されること");
  assert.equal(inserted[0]?.pos, "beforebegin");
  assert.equal(byId.get("unipa-copy-assignment-btn")?.textContent, "課題内容をコピー");
});

test("material_bulk_dl: DL開始ボタンに主操作クラスを付与しEscapeで閉鎖＆リスナー解除する", () => {
  const byId = new Map();
  const listeners = new Map();
  let dlButton = null;
  const makeNode = (tag, cls = "", text = "") => {
    const el = makeFakeElement(tag);
    el.className = cls;
    el.textContent = text;
    el.parentElement = null;
    Object.defineProperty(el, "id", {
      get() { return el._id || ""; },
      set(v) { el._id = v; if (v) byId.set(v, el); }
    });
    el.append = (...children) => { el.children.push(...children); };
    el.prepend = (c) => { el.children.unshift(c); if (c.children) dlButton = c.children[0] || dlButton; };
    el.insertAdjacentElement = () => {};
    el.remove = () => { if (el._id) byId.delete(el._id); };
    el.matches = (s) => s === "table" && tag === "table";
    el.closest = () => null;
    el.setAttribute = () => {};
    return el;
  };
  const pagTop = makeNode("div", "ui-paginator-top");
  pagTop.querySelector = () => null;
  const th = makeNode("th", "", "授業資料名");
  const matTable = makeNode("table");
  matTable.querySelectorAll = (s) => (s === "thead th" ? [th] : []);
  const dt = makeNode("div", "ui-datatable");
  dt.querySelector = (s) => (s.includes("paginator-top") ? pagTop : s === "table" ? matTable : null);
  dt.classList = { contains: (c) => c === "ui-datatable" };

  const link = makeNode("a", "", "第1回講義資料");
  link.closest = (s) => (s === "tr" ? { querySelector: () => ({ textContent: "第1回" }) } : null);

  const sandbox = {
    Set, Map, Array, Object, String, Number, Boolean, RegExp, JSON, Promise,
    localStorage: { getItem: () => null, setItem: () => {} },
    document: {
      body: { append: (n) => { if (n.id) byId.set(n.id, n); } },
      getElementById: (id) => byId.get(id) || null,
      createElement: (tag) => makeNode(tag),
      querySelectorAll: (s) => {
        if (s.includes(".ui-datatable")) return [dt];
        if (s === "td.colSizeTitle a") return [link];
        return [];
      },
      addEventListener: (type, fn) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener: (type, fn) => {
        listeners.get(type)?.delete(fn);
      }
    },
    UnipaExt: {
      utils: {
        el: (tag, cls, text) => makeNode(tag, cls, text),
        button: (label, cls, onClick) => {
          const b = makeNode("button", cls, label);
          b.addEventListener("click", onClick);
          return b;
        },
        createSvgIcon: () => null
      },
      scanner: { getCourseContext: () => "法学" },
      updateWizard: { downloadMaterials: async () => ({ ok: true }) }
    }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readSrc("src/content/material_bulk_dl.js"), sandbox, { filename: "material_bulk_dl.js" });

  sandbox.UnipaExt.materialBulkDl.apply({ materialBulkDownloadEnabled: true });
  assert.ok(dlButton, "一括ダウンロードボタンが生成されること");
  dlButton.click();

  const dialog = byId.get("unipa-material-group-dialog");
  assert.ok(dialog, "ダイアログが開くこと");
  assert.equal(listeners.get("keydown")?.size, 1, "Escape監視リスナーが登録されること");

  const startBtn = dialog.children[0].children.find((c) => c.className === "unipa-material-group-dialog__actions")?.children[1];
  assert.match(startBtn?.className || "", /\bunipa-material-bulk-start\b/, "DL開始ボタンに主操作クラスが付くこと");

  // Escape で閉じてリスナー解除
  for (const fn of Array.from(listeners.get("keydown"))) fn({ key: "Escape", preventDefault() {} });
  assert.equal(byId.has("unipa-material-group-dialog"), false, "Escapeでダイアログが閉じること");
  assert.equal(listeners.get("keydown")?.size, 0, "閉鎖後にkeydownリスナーが解除されること");

  // 再オープン → stop() で閉じてリスナー解除
  dlButton.click();
  assert.equal(listeners.get("keydown")?.size, 1);
  sandbox.UnipaExt.materialBulkDl.stop();
  assert.equal(byId.has("unipa-material-group-dialog"), false);
  assert.equal(byId.has("unipa-material-group-backdrop"), false, "stop()後にバックドロップが解除されること");
  assert.equal(listeners.get("keydown")?.size, 0, "stop()後にkeydownリスナーが解除されること");

  // 再オープン → バックドロップクリックでダイアログ・バックドロップ・keydownリスナー解除
  dlButton.click();
  const backdrop = byId.get("unipa-material-group-backdrop");
  assert.ok(backdrop, "バックドロップが生成されること");
  backdrop.click();
  assert.equal(byId.has("unipa-material-group-dialog"), false, "バックドロップクリックでダイアログが閉じること");
  assert.equal(byId.has("unipa-material-group-backdrop"), false, "バックドロップクリックでバックドロップが消えること");
  assert.equal(listeners.get("keydown")?.size, 0, "バックドロップクリック後にkeydownリスナーが解除されること");
});

test("シラバス本文検索: MAX_DEEP_FETCH(30)・可視行フィルタ・350ms待機が効く", () => {
  const src = readSrc("src/content/syllabus_refine.js");
  assert.match(src, /const MAX_DEEP_FETCH = 30;/, "取得上限が30件であること");
  assert.match(src, /const DEEP_FETCH_DELAY_MS = 350;/, "待機間隔が350msであること");
  assert.match(src, /\.filter\(\(row\) => !row\.classList\?\.contains\?\.\("unipa-user-hidden"\)\)/, "可視行のみ対象とすること");
  assert.match(src, /if \(fetched >= MAX_DEEP_FETCH\)/, "上限到達で停止すること");
});

test("課題詳細コピーボタン: アコーディオンヘッダー統合と伝播抑止", () => {
  const src = readSrc("src/content/dashboard/submission_handler.js");
  assert.match(src, /accHeader\.classList\.add\("unipa-has-copy-btn"\)/, "アコーディオンヘッダーへクラス付与すること");
  assert.match(src, /copyBtn\.classList\.add\("is-in-accordion-header"\)/, "ボタンへ統合クラス付与すること");
  assert.match(src, /accHeader\.appendChild\(copyBtn\)/, "ボタンをヘッダー内へ配置すること");
  assert.match(src, /event\?\.preventDefault\?\.\(\);\s*event\?\.stopPropagation\?\.\(\);/, "クリック時に開閉トグル伝播を抑止すること");
});

test("設定UI整理回帰: 背景グループ理由一括化・公式テーマ設定の折りたたみ＆文言統一・機能一覧の旧文言削除", () => {
  const popupJs = readSrc("src/popup/popup.js");
  assert.match(popupJs, /groupId:\s*"group-custom-bg"/, "customBgEnabled=false は group-custom-bg 単位で理由表示すること");
  assert.match(popupJs, /"group-custom-bg"[\s\S]*setGroupReason/, "applyControlStates で group-custom-bg を更新すること");
  assert.match(popupJs, /is-filter-visible/, "検索・変更済みフィルタ時は折りたたみグループも表示すること");

  const officialTheme = readSrc("src/content/official_theme_panel.js");
  assert.equal(officialTheme.includes("OS設定に合わせる"), true, "公式テーマ設定が「OS設定に合わせる」に統一されていること");
  assert.equal(officialTheme.includes("システムに合わせる"), false, "旧文言「システムに合わせる」が残っていないこと");
  assert.match(officialTheme, /autoRowEl\.hidden = !bgOn;/, "背景OFF時に自動配色行を隠すこと");
  assert.match(officialTheme, /slidersRowEl\.hidden = !bgOn;/, "背景OFF時に背景調整スライダー行を隠すこと");

  const featuresJs = readSrc("src/features/features.js");
  assert.equal(featuresJs.includes("通知音"), false, "機能一覧から廃止済みの通知音文言が削除されていること");
  assert.equal(featuresJs.includes("公式UI・管理"), false, "機能一覧から旧タブ名「公式UI・管理」が削除されていること");
  assert.equal(featuresJs.includes("テーマ配色・背景画像・色分け"), false, "機能一覧から旧セクション名が残っていないこと");
});

test("初回導入・更新案内回帰: 廃止済みタイマー停止記述なし・installモード導線", () => {
  const welcomeJs = readSrc("src/welcome/welcome.js");
  const welcomeHtml = readSrc("src/welcome/welcome.html");
  const updateNoticeJs = readSrc("src/content/update_notice.js");
  const swJs = readSrc("src/background/service_worker.js");

  const block253 = welcomeJs.match(/"2\.5\.3":\s*Object\.freeze\(\{[\s\S]*?\}\),\s*"2\.5\.2":/)?.[0] || "";
  assert.ok(block253.length > 0, "RELEASE_NOTES に 2.5.3 が存在すること");
  const manifest = JSON.parse(readSrc("manifest.json"));
  assert.equal(manifest.version, "2.5.4", "manifest.json のバージョンが 2.5.4 であること");
  const block254 = welcomeJs.match(/"2\.5\.4":\s*Object\.freeze\(\{[\s\S]*?\}\),\s*"2\.5\.3":/)?.[0] || "";
  assert.ok(block254.length > 0, "RELEASE_NOTES に 2.5.4 が存在すること");
  assert.equal(block254.includes("OKLCH"), true, "2.5.4 リリースノートに OKLCH 改善が含まれること");
  assert.equal(block253.includes("回答タイマーの停止"), false, "2.5.3 に廃止済みのタイマー停止説明が残っていないこと");
  assert.equal(welcomeHtml.includes("タイマー停止"), false, "welcome.html 静的本文にタイマー停止が残っていないこと");
  assert.equal(updateNoticeJs.includes("タイマー停止"), false, "update_notice.js にタイマー停止が残っていないこと");
  assert.equal(welcomeJs.includes('params.get("mode") === "install"'), true, "welcome.js が mode=install を処理すること");
  assert.equal(swJs.includes("src/welcome/welcome.html?mode=install"), true, "service_worker.js が初回導入時に mode=install を開くこと");
});

test("総合レビュー回帰: syllabusRefine.stop() クラッシュ解消・license単一ソース・a11y/UX", () => {
  // 1) syllabusRefine.stop() に未定義 audioCtx 参照が無いこと & 実行して ReferenceError が起きないこと
  const syllabusSrc = readSrc("src/content/syllabus_refine.js");
  assert.equal(syllabusSrc.includes("audioCtx"), false, "syllabus_refine.js に未定義 audioCtx が残っていないこと");
  assert.match(syllabusSrc, /event\.key === "Enter"/, "シラバス本文検索入力で Enter 実行に対応すること");
  assert.match(syllabusSrc, /event\.key === "Escape"/, "シラバス検索入力で Escape クリアに対応すること");
  const syllabusSandbox = {
    console,
    location: { pathname: "/uprx/up/km/kmh006/Kmh00601.xhtml", search: "" },
    clearTimeout,
    setTimeout,
    document: {
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      documentElement: {}
    },
    UnipaExt: { utils: { sleep: async () => {} }, storage: { read: async () => ({}), write: async () => {} } }
  };
  syllabusSandbox.globalThis = syllabusSandbox;
  vm.createContext(syllabusSandbox);
  vm.runInContext(syllabusSrc, syllabusSandbox, { filename: "syllabus_refine.js" });
  assert.doesNotThrow(() => syllabusSandbox.UnipaExt.syllabusRefine.stop());

  // 2) portal_lesson_enhancer: クリップボード失敗表示・曜日ヘッダ keyboard/ARIA・時間割ジャンプ aria-label
  const lessonSrc = readSrc("src/content/enhancers/portal_lesson_enhancer.js");
  assert.match(lessonSrc, /copyBtn\.textContent = copied \? "済" : "失敗";/, "コピー失敗時に誤って「済」を出さないこと");
  assert.match(lessonSrc, /headerLi\.setAttribute\("role", "button"\);/, "曜日ヘッダに role=button を付与すること");
  assert.match(lessonSrc, /headerLi\.tabIndex = 0;/, "曜日ヘッダをフォーカス可能にすること");
  assert.match(lessonSrc, /headerLi\.setAttribute\("aria-expanded", "true"\);/, "曜日ヘッダに aria-expanded を付与すること");
  assert.match(lessonSrc, /event\.key !== "Enter" && event\.key !== " "/, "曜日ヘッダが Enter/Space で開閉すること");
  assert.match(lessonSrc, /jump\.setAttribute\("aria-label", `「\$\{courseName\}」のクラスプロファイルを開く`\);/, "時間割ジャンプボタンに科目名入り aria-label を付与すること");

  // 3) material_bulk_dl: 0件無効化・件数表示・フォーカス復元・フォーカストラップ
  const bulkSrc = readSrc("src/content/material_bulk_dl.js");
  assert.match(bulkSrc, /start\.disabled = count === 0;/, "0件選択時にDL開始ボタンを無効化すること");
  assert.match(bulkSrc, /DL開始（\$\{count\}件）/, "選択件数をDL開始ボタンに表示すること");
  assert.match(bulkSrc, /previouslyFocused = triggerEl;/, "開く前のフォーカス要素を保存すること");
  assert.match(bulkSrc, /restoreTarget\.focus\(\);/, "閉鎖時にフォーカスを復元すること");
  assert.match(bulkSrc, /event\.key === "Tab"/, "ダイアログ内で Tab フォーカストラップを行うこと");

  // 4) outage_drafts & CSS: デッドコード除去・a11y
  const outageSrc = readSrc("src/content/outage_drafts.js");
  assert.equal(outageSrc.includes("failureRecorded"), false, "未使用の failureRecorded が削除されていること");
  assert.equal(outageSrc.includes("clearStaleFailureFlagIfHealthy"), false, "未使用の clearStaleFailureFlagIfHealthy が削除されていること");
  assert.match(outageSrc, /overlay\.setAttribute\("aria-modal", "true"\);/, "貼付確認ダイアログに aria-modal=true があること");
  assert.match(outageSrc, /toast\.setAttribute\("role", "status"\);/, "トーストに role=status があること");
  assert.match(outageSrc, /toast\.setAttribute\("aria-live", "polite"\);/, "トーストに aria-live=polite があること");
  assert.equal(readSrc("src/content/css/app.css").includes("#unipa-outage-draft-banner"), false, "app.css に未使用バナーセレクタが残っていないこと");
  assert.equal(readSrc("src/content/css/dark_site.css").includes("#unipa-outage-draft-banner"), false, "dark_site.css に未使用バナーセレクタが残っていないこと");

  // 5) license_gate.js / license.js 単一ソース化 & package.mjs 整合
  const gateSrc = readSrc("src/shared/license_gate.js");
  const licenseSrc = readSrc("src/shared/license.js");
  const packageSrc = readSrc("scripts/package.mjs");
  assert.equal(gateSrc.includes("LEGACY_STORAGE_KEYS"), false, "license_gate.js に未使用 LEGACY_STORAGE_KEYS を残さないこと");
  assert.equal(gateSrc.includes("sanitizePublicRecord"), false, "license_gate.js に未使用 sanitizePublicRecord を残さないこと");
  assert.equal(/const DEFAULT_CONFIG\s*=/.test(licenseSrc), false, "license.js に DEFAULT_CONFIG の重複定義が無いこと");
  assert.match(packageSrc, /\[\["src", "shared", "license_gate\.js"\]\]/, "package.mjs の置換対象が license_gate.js に一本化されていること");
  assert.match(gateSrc, /  const DEFAULT_CONFIG = Object\.freeze\(\{[\s\S]*?\n  \}\);/, "license_gate.js が package.mjs の DEFAULT_CONFIG 置換パターンに一致すること");

  // 6) header_button / update_notice / portal_tabs_renderer / autosave a11y
  assert.match(readSrc("src/content/header_button.js"), /aria-haspopup.*dialog/, "設定ボタンに aria-haspopup=dialog を付与すること");
  assert.match(readSrc("src/content/header_button.js"), /closeButton\.focus\?\.\(\);/, "オーバーレイ表示時にフォーカスを移動すること");
  assert.match(readSrc("src/content/update_notice.js"), /previouslyFocused/, "更新通知がフォーカス復元を行うこと");
  assert.match(readSrc("src/content/dashboard/portal_tabs_renderer.js"), /li\.setAttribute\("aria-controls", spec\.panelId\);/, "拡張タブに aria-controls を付与すること");
  assert.match(readSrc("src/content/dashboard/portal_tabs_renderer.js"), /ArrowRight/, "拡張タブが矢印キー移動に対応すること");
  assert.match(readSrc("src/content/autosave.js"), /aria-live.*polite/, "下書きバー・文字数カウンタに aria-live=polite を付与すること");
  assert.equal(readSrc("src/welcome/welcome.js").includes('manifest.version === "2.5.1"'), false, "welcome.js から到達不能な 2.5.1 分岐が削除されていること");
});

test("ダッシュボードサイズ統一・3段階切替回帰: 既定normal・popup連動・theme.css重複なし", () => {
  const constantsSrc = readSrc("src/shared/constants.js");
  const popupHtml = readSrc("src/popup/popup.html");
  const popupJs = readSrc("src/popup/popup.js");
  const uiRendererSrc = readSrc("src/content/dashboard/ui_renderer.js");
  const appCss = readSrc("src/content/css/app.css");
  const themeCss = readSrc("src/content/css/theme.css");

  assert.match(constantsSrc, /dashboardSize:\s*"normal"/, "既定サイズが normal であること");
  assert.match(popupHtml, /id="dashboardSize"/, "popup.html に #dashboardSize セレクトがあること");
  assert.match(popupJs, /dashboardSize:\s*\["compact", "normal", "large"\]/, "popup.js の ENUM_OPTIONS に dashboardSize があること");
  assert.match(popupJs, /"dashboardSize",\s*"dashboardShowTasks"/, "ダッシュボードOFF時に dashboardSize も無効化されること");
  assert.match(uiRendererSrc, /panel\.dataset\.dashboardSize = dashboardSize;/, "data-dashboard-size 属性が設定されること");
  assert.match(uiRendererSrc, /unipa-dashboard__size-switcher/, "サイズ切替スイッチャーが描画されること");
  assert.match(appCss, /\[data-dashboard-size="compact"\]/, "compact サイズ変数が定義されていること");
  assert.match(appCss, /\[data-dashboard-size="large"\]/, "large サイズ変数が定義されていること");
  assert.equal(/\.unipa-dashboard__header\s*\{\s*padding:/.test(themeCss), false, "theme.css に重複した .unipa-dashboard__header padding 指定が残っていないこと");
  assert.equal(/\.unipa-dashboard__tabs\s*\{\s*padding:/.test(themeCss), false, "theme.css に重複した .unipa-dashboard__tabs padding 指定が残っていないこと");
});

test("壁紙ぼかし補完・マウス操作UI・OKLCH自動配色・ダッシュボードリサイズ回帰", () => {
  const constantsSrc = readSrc("src/shared/constants.js");
  const themeUtilsSrc = readSrc("src/shared/theme_utils.js");
  const earlyUxSrc = readSrc("src/content/early_ux.js");
  const themeCss = readSrc("src/content/css/theme.css");
  const popupHtml = readSrc("src/popup/popup.html");
  const popupJs = readSrc("src/popup/popup.js");
  const officialSrc = readSrc("src/content/official_theme_panel.js");
  const uiRendererSrc = readSrc("src/content/dashboard/ui_renderer.js");

  assert.match(constantsSrc, /customBgScale:\s*100/, "既定 customBgScale が 100 であること");
  assert.match(themeUtilsSrc, /function rgbToOklch\(/, "OKLCH 変換が実装されていること");
  assert.match(themeUtilsSrc, /function computeBackgroundTransform\(/, "computeBackgroundTransform が定義されていること");
  assert.match(earlyUxSrc, /unipa-custom-bg-fill/, "early_ux.js がぼかし補完レイヤーを生成すること");
  assert.match(earlyUxSrc, /"customBgScale"/, "early_ux.js のスナップショットに customBgScale が含まれること");
  assert.match(themeCss, /data-unipa-custom-bg-fill="true"/, "theme.css にぼかし補完レイヤールールがあること");
  assert.match(popupHtml, /id="customBgScale"/, "popup.html に #customBgScale スライダーがあること");
  assert.match(popupHtml, /min="-50"/, "popup.html の位置スライダーが -50〜150 に対応すること");
  assert.match(popupJs, /bindBgPreviewStage/, "popup.js にマウス直接操作ステージがバインドされること");
  assert.match(officialSrc, /unipa-official-bg-fill/, "official_theme_panel.js にぼかし補完プレビューがあること");
  assert.match(officialSrc, /reset-bg-transform/, "official_theme_panel.js に位置リセットボタンがあること");
  assert.match(uiRendererSrc, /unipa-dashboard__resize-handle/, "ダッシュボードにマウスドラッグリサイズハンドルがあること");
});
