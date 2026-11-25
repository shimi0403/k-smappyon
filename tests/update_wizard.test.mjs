import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const wizardCode = fs.readFileSync(path.join(root, "..", "src", "content", "update_wizard.js"), "utf8");

function makeSessionStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear()
  };
}

function makeFakeElement(tag, opts = {}) {
  const attrs = new Map(Object.entries(opts.attrs || {}));
  const children = opts.children || [];
  const classListSet = new Set(String(opts.className || "").split(/\s+/).filter(Boolean));
  const el = {
    tagName: String(tag || "DIV").toUpperCase(),
    id: opts.id || "",
    className: opts.className || "",
    textContent: opts.textContent || "",
    innerText: opts.innerText ?? opts.textContent ?? "",
    disabled: Boolean(opts.disabled),
    isConnected: opts.isConnected !== false,
    offsetParent: opts.offsetParent === undefined ? {} : opts.offsetParent,
    dataset: { ...(opts.dataset || {}) },
    style: {},
    children,
    classList: {
      add: (...c) => c.forEach((x) => classListSet.add(x)),
      remove: (...c) => c.forEach((x) => classListSet.delete(x)),
      contains: (c) => classListSet.has(c)
    },
    setAttribute: (k, v) => attrs.set(k, String(v)),
    getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
    hasAttribute: (k) => attrs.has(k),
    removeAttribute: (k) => attrs.delete(k),
    append: (...items) => {
      items.forEach((item) => {
        if (item && typeof item === "object") children.push(item);
      });
    },
    remove: () => {
      el._removed = true;
    },
    click: () => {
      opts.onClick?.(el);
    },
    closest: (sel) => {
      if (sel.includes("[data-unipa-extension") && el.dataset?.unipaExtension) return el;
      return opts.closestMap?.[sel] || null;
    },
    querySelector: (sel) => el.querySelectorAll(sel)[0] || null,
    querySelectorAll: (sel) => opts.queryAll?.(sel) || []
  };
  return el;
}

function setupHarness({
  route = "portal",
  title = "K-SMAPYⅡ",
  bodyText = "",
  errFormText = "",
  hasMenuForm = true,
  settings = {},
  initialStore = {},
  courseContext = "",
  courseLinks = [],
  leftAnchors = [],
  enqButtons = [],
  enqRows = 0,
  testButtons = [],
  courseTopCounts = [],
  controlByText = null,
  onActivateRoute = null,
  onExpandAccordions = null,
  onRescan = null
} = {}) {
  let store = JSON.parse(JSON.stringify(initialStore));
  const session = makeSessionStorage();
  const keys = {
    updateWizard: "unipa.update.wizard",
    materialDownload: "unipa.material.download",
    directNav: "unipa.direct.nav",
    questionnaireEntries: "unipa.questionnaire.entries",
    questionnaireCourseMap: "unipa.questionnaire.course-map",
    profileCourseState: "unipa.profile.course-state",
    deadlineEntries: "unipa.deadline.entries"
  };

  let appendedWizard = null;
  const renderedHistory = [];
  let formSubmittedCount = 0;

  const docEl = makeFakeElement("HTML", { dataset: { unipaPage: route } });
  const body = makeFakeElement("BODY", { innerText: bodyText, textContent: bodyText });
  body.append = (node) => {
    if (node?.id === "unipa-update-wizard") {
      appendedWizard = node;
      renderedHistory.push({
        isError: node.classList.contains("is-error"),
        text: node.textContent || ""
      });
    }
  };

  const errFormEl = errFormText ? makeFakeElement("FORM", { id: "errForm", textContent: errFormText, innerText: errFormText }) : null;
  const menuFormEl = hasMenuForm ? makeFakeElement("FORM", { id: "menuForm" }) : null;

  const findById = (id) => {
    if (id === "unipa-update-wizard") return appendedWizard && !appendedWizard._removed ? appendedWizard : null;
    if (id === "errForm") return errFormEl;
    if (id === "menuForm") return menuFormEl;
    return null;
  };

  const queryAll = (sel) => {
    if (sel.includes(".enqHeaderGrid")) return Array.from({ length: enqRows }, (_, i) => makeFakeElement("DIV", { id: `enq-${i}` }));
    if (sel.includes("#funcLeftContent a")) return leftAnchors;
    if (sel.includes("#funcHeader button") || sel.includes("#funcContent button") || sel.includes("cpFuncPanel")) return [...enqButtons, ...testButtons];
    return [];
  };

  globalThis.window = {
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout
  };
  globalThis.sessionStorage = session;
  globalThis.location = { href: "https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pky001/Pky00102.xhtml", pathname: "/uprx/up/pk/pky001/Pky00102.xhtml" };
  globalThis.HTMLFormElement = function HTMLFormElement() {};
  globalThis.HTMLFormElement.prototype = {
    submit: () => { formSubmittedCount += 1; }
  };
  globalThis.document = {
    readyState: "complete",
    title,
    documentElement: docEl,
    body,
    addEventListener: () => {},
    getElementById: findById,
    createElement: (tag) => makeFakeElement(tag),
    querySelector: (sel) => queryAll(sel)[0] || null,
    querySelectorAll: queryAll
  };

  globalThis.UnipaExt = {
    build: "test",
    constants: { storageKeys: keys },
    utils: {
      el: (tag, cls, txt) => makeFakeElement(tag, { className: cls, textContent: txt }),
      button: (txt, cls, handler) => makeFakeElement("BUTTON", { className: cls, textContent: txt, onClick: handler }),
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      safeClick: (node) => node?.click?.(),
      normalizeStoredList: (v) => (Array.isArray(v) ? v : Array.isArray(v?.entries) ? v.entries : []),
      debugLog: () => {}
    },
    storage: {
      getSettings: async () => ({
        wizardShowQuestionnaires: true,
        wizardShowProfile: true,
        wizardShowPortal: true,
        profileQuestionnaireCheckAll: false,
        ...settings
      }),
      read: async (req) => {
        if (Array.isArray(req)) return Object.fromEntries(req.map((k) => [k, store[k]]));
        return { [req]: store[req] };
      },
      write: async (patch) => {
        store = { ...store, ...JSON.parse(JSON.stringify(patch)) };
      }
    },
    pageContext: {
      ROUTES: {
        questionnaires: { label: "アンケート一覧", menuLabels: ["アンケート回答"] },
        profile: { label: "クラスプロファイル", menuLabels: ["クラスプロファイル"] },
        portal: { label: "ホーム", menuLabels: ["TOP", "ホーム"] }
      },
      detectPageType: () => route,
      findControlByText: (labels) => (typeof controlByText === "function" ? controlByText(labels) : controlByText),
      activateRoute: async (targetRoute) => {
        if (onActivateRoute) return onActivateRoute(targetRoute);
        return { ok: true };
      }
    },
    pageEnhancer: {
      expandAccordions: async (...args) => {
        if (onExpandAccordions) return onExpandAccordions(...args);
        return { done: true, closed: 0, open: 1, links: leftAnchors.length };
      }
    },
    scanner: {
      getCourseContext: () => courseContext,
      findCourseLinks: () => courseLinks,
      scanCourseTopCounts: () => courseTopCounts,
      cleanCourseLabel: (v) => String(v || "").trim(),
      scanQuestionnaireAnswerPage: () => false
    },
    deadlineDashboard: {
      rescan: async () => {
        if (onRescan) return onRescan();
      }
    }
  };

  new Function(wizardCode)();
  return {
    wizard: globalThis.UnipaExt.updateWizard,
    getStore: () => store,
    getWizardEl: () => findById("unipa-update-wizard"),
    getRenderedHistory: () => renderedHistory,
    getFormSubmittedCount: () => formSubmittedCount,
    session
  };
}

test("questionnaires画面からprofile移動時は旧ViewState POST再発射をせずホーム経由にフォールバックする", async () => {
  const routesCalled = [];
  const env = setupHarness({
    route: "questionnaires",
    onActivateRoute: (r) => {
      routesCalled.push(r);
      return { ok: true };
    }
  });
  // 古いquicklinkPostスナップショットが残存していても絶対に再発射しないこと
  env.session.setItem("unipa.profile.quicklinkPost", JSON.stringify({
    action: "https://ksmapy.kokugakuin.ac.jp/uprx/up/bs/bsa001/Bsa00101.xhtml",
    fields: [["javax.faces.ViewState", "old-stale-viewstate"]],
    at: Date.now()
  }));

  await env.wizard.start({ source: "manual" });
  await new Promise((r) => setTimeout(r, 80));

  assert.equal(env.getFormSubmittedCount(), 0, "別画面からの旧ViewStateフォーム再送信(エラーの原因)をしてはならない");
  assert.ok(routesCalled.includes("portal"), "ホーム(portal)経由の正規ルートを選択すること");
});

test("Error Page上の操作競合メッセージは安全に停止し、正常画面の本文文言には誤反応しない", async () => {
  const token = "tab-1";
  const errorEnv = setupHarness({
    route: "unknown",
    title: "Error Page",
    hasMenuForm: false,
    bodyText: "別の画面で操作されたため、この画面の操作は無効となりました。",
    initialStore: {
      "unipa.update.wizard": {
        active: true,
        tabToken: token,
        stepIndex: 1,
        steps: [{ route: "questionnaires", label: "アンケート" }, { route: "profile", label: "クラスプロファイル" }],
        completed: {}
      }
    }
  });
  errorEnv.session.setItem("unipa.update.wizard.tab-token", token);
  await errorEnv.wizard.resume();
  const savedAfterError = errorEnv.getStore()["unipa.update.wizard"];
  assert.equal(savedAfterError.active, false, "操作競合のError Page上ではウィザードを停止すること");
  assert.equal(errorEnv.getWizardEl()?.classList?.contains("is-error"), true, "エラー表示を出して停止すること");

  // 正常ポータル上のお知らせに単語が入っていても誤停止しない
  const portalEnv = setupHarness({
    route: "portal",
    hasMenuForm: true,
    bodyText: "お知らせ: 別の画面で操作しないでください。セッション切れに注意。",
    initialStore: {
      "unipa.update.wizard": {
        active: true,
        tabToken: token,
        stepIndex: 2,
        steps: [{ route: "questionnaires", label: "アンケート" }, { route: "profile", label: "クラスプロファイル" }, { route: "portal", label: "ホーム" }],
        completed: { questionnaires: "2026-11-17T00:00:00Z", profile: "2026-11-17T00:00:01Z" }
      }
    }
  });
  portalEnv.session.setItem("unipa.update.wizard.tab-token", token);
  await portalEnv.wizard.resume();
  await new Promise((r) => setTimeout(r, 80));
  const savedAfterPortal = portalEnv.getStore()["unipa.update.wizard"];
  assert.notEqual(savedAfterPortal.stopReason, "error-page");
  assert.notEqual(savedAfterPortal.stopReason, "conflict-error");
});

test("unknown画面上の共通メニュー文字には誤到着せず、skipFreshSteps全スキップ時は即完了する", async () => {
  const routesCalled = [];
  const token = "tab-2";
  const unknownEnv = setupHarness({
    route: "unknown",
    hasMenuForm: true,
    controlByText: () => makeFakeElement("A", { textContent: "アンケート回答" }),
    onActivateRoute: (r) => {
      routesCalled.push(r);
      return { ok: true };
    },
    initialStore: {
      "unipa.update.wizard": {
        active: true,
        tabToken: token,
        stepIndex: 0,
        lastNavIndex: 0,
        lastNavAt: Date.now(),
        unknownAttempts: 3,
        steps: [{ route: "questionnaires", label: "アンケート" }, { route: "portal", label: "ホーム" }],
        completed: {}
      }
    }
  });
  unknownEnv.session.setItem("unipa.update.wizard.tab-token", token);
  await unknownEnv.wizard.resume();
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(unknownEnv.getStore()["unipa.update.wizard"].stepIndex, 0, "unknown画面で誤ってstepIndexを進めてはならない");

  // skipFreshStepsで新鮮キャッシュのあるquestionnaireステップがスキップされること
  const skipEnv = setupHarness({
    route: "portal",
    initialStore: {
      "unipa.questionnaire.entries": {
        entries: [],
        fetchedAt: new Date().toISOString()
      }
    }
  });
  await skipEnv.wizard.start({ source: "automatic-login" });
  await new Promise((r) => setTimeout(r, 60));
  const st = skipEnv.getStore()["unipa.update.wizard"];
  assert.equal(st.stepIndex, 1, "新鮮なquestionnaireステップはスキップしてprofile(1)へ進むこと");
});

test("クラスプロファイル巡回: 展開待ちゼロで非表示リンクを即クリックし、enqButton押下時は二重クリックしない", async () => {
  let expandCalls = 0;
  let leftClickCount = 0;
  let enqClickCount = 0;

  const hiddenAnchor = makeFakeElement("A", {
    textContent: "法学入門",
    offsetParent: null, // アコーディオン閉・非表示
    onClick: () => { leftClickCount += 1; }
  });
  const enqBtn = makeFakeElement("BUTTON", {
    textContent: "アンケート回答",
    onClick: () => { enqClickCount += 1; }
  });

  // 1) 非表示左リンクでも展開せず即クリックで遷移できること
  const fastToken = "tab-fast";
  const envFast = setupHarness({
    route: "profile",
    settings: { profileQuestionnaireCheckAll: true },
    courseContext: "民法総則",
    courseLinks: [{ index: 0, label: "法学入門" }],
    leftAnchors: [hiddenAnchor],
    enqRows: 1,
    initialStore: {
      "unipa.update.wizard": {
        active: true,
        tabToken: fastToken,
        stepIndex: 1,
        steps: [
          { route: "questionnaires", label: "アンケート" },
          { route: "profile", label: "クラスプロファイル" },
          { route: "portal", label: "ホーム" }
        ],
        completed: { questionnaires: new Date().toISOString() }
      },
      "unipa.questionnaire.entries": { entries: [], fetchedAt: new Date().toISOString() },
      "unipa.profile.course-state": { lastRunId: "", enqMode: true, runVisited: [], courses: {} }
    },
    onExpandAccordions: () => {
      expandCalls += 1;
      return { done: true, closed: 0, open: 1, links: 1 };
    }
  });
  envFast.session.setItem("unipa.update.wizard.tab-token", fastToken);

  const t0 = Date.now();
  await envFast.wizard.resume();
  await new Promise((r) => setTimeout(r, 120));
  const elapsed = Date.now() - t0;

  assert.equal(expandCalls, 0, "左リンクがDOMに存在する場合はアコーディオン展開待ちをしないこと");
  assert.equal(leftClickCount, 1, "非表示リンクでも1回だけクリックして次科目へ即移動すること");
  assert.ok(elapsed < 400, `過剰スリープなしで高速遷移すること (実測 ${elapsed}ms)`);

  // 2) enqButton押下時は同じtickで続けて左リンクを重ね打ちしないこと
  leftClickCount = 0;
  enqClickCount = 0;
  const enqToken = "tab-enq";
  const envEnq = setupHarness({
    route: "profile",
    settings: { profileQuestionnaireCheckAll: true },
    courseContext: "民法総則",
    courseLinks: [{ index: 0, label: "法学入門" }],
    leftAnchors: [hiddenAnchor],
    enqButtons: [enqBtn],
    enqRows: 0,
    initialStore: {
      "unipa.update.wizard": {
        active: true,
        tabToken: enqToken,
        stepIndex: 1,
        steps: [
          { route: "questionnaires", label: "アンケート" },
          { route: "profile", label: "クラスプロファイル" },
          { route: "portal", label: "ホーム" }
        ],
        completed: { questionnaires: new Date().toISOString() }
      },
      "unipa.questionnaire.entries": { entries: [], fetchedAt: new Date().toISOString() }
    }
  });
  envEnq.session.setItem("unipa.update.wizard.tab-token", enqToken);
  await envEnq.wizard.resume();
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(enqClickCount, 1, "初回科目でアンケート回答ボタンを1回クリックすること");
  assert.equal(leftClickCount, 0, "アンケート回答ボタン押下後に同じtick内で左リンクを二重クリックしないこと");
  await envEnq.wizard.stop();
});

test("進行に影響しない遷移スキップ・login画面待機・セッション一時リトライで赤エラー(.is-error)を出さない", async () => {
  // 1) activateRouteが失敗して次ステップへ進んでも .is-error を描画しない
  const navFailEnv = setupHarness({
    route: "portal",
    settings: { wizardShowQuestionnaires: true, wizardShowProfile: false, wizardShowPortal: true },
    onActivateRoute: () => ({ ok: false, reason: "control-not-found" })
  });
  await navFailEnv.wizard.start({ source: "automatic-login" });
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(
    navFailEnv.getRenderedHistory().some((item) => item.isError),
    false,
    "次ステップへ自動進行するときに .is-error 赤エラーを表示してはならない"
  );
  await navFailEnv.wizard.stop();

  // 2) route=login で「セッションが切れ」テキストがあってもエラー枠を出さず自動ログイン待機する
  const loginSessionEnv = setupHarness({
    route: "login",
    title: "ログイン",
    hasMenuForm: false,
    bodyText: "セッションが無効またはタイムアウトしました。再度ログインしてください。",
    initialStore: {
      "unipa.update.wizard": {
        active: true,
        tabToken: "default",
        stepIndex: 0,
        steps: [{ route: "questionnaires", label: "アンケート" }, { route: "portal", label: "ホーム" }],
        completed: {}
      }
    }
  });
  loginSessionEnv.session.setItem("unipa.update.wizard.tab-token", "default");
  await loginSessionEnv.wizard.resume();
  assert.equal(
    loginSessionEnv.getRenderedHistory().some((item) => item.isError),
    false,
    "login画面ではセッション文言があっても赤エラーを出さないこと"
  );
  await loginSessionEnv.wizard.stop();

  // 3) Error Page 初回リトライ時も赤エラーは出さず通常案内表示にすること
  const retryEnv = setupHarness({
    route: "unknown",
    title: "Error Page",
    hasMenuForm: false,
    errFormText: "セッションが切れました。",
    initialStore: {
      "unipa.update.wizard": {
        active: true,
        tabToken: "default",
        stepIndex: 0,
        sessionRetries: 0,
        steps: [{ route: "questionnaires", label: "アンケート" }, { route: "portal", label: "ホーム" }],
        completed: {}
      }
    }
  });
  retryEnv.session.setItem("unipa.update.wizard.tab-token", "default");
  await retryEnv.wizard.resume();
  assert.equal(retryEnv.getStore()["unipa.update.wizard"].sessionRetries, 1);
  assert.equal(
    retryEnv.getRenderedHistory().some((item) => item.isError),
    false,
    "セッション再試行の途中では赤エラーを出さないこと"
  );
  await retryEnv.wizard.stop();
});

test("クラスプロファイル巡回: テスト残り件数がある科目はテストボタンを1回開き、0件科目では開かない", async () => {
  let testBtnClicks = 0;
  let enqBtnClicks = 0;
  const testBtn = makeFakeElement("BUTTON", {
    textContent: "テスト 残り 1/2 件",
    onClick: () => { testBtnClicks += 1; }
  });
  const enqBtn = makeFakeElement("BUTTON", {
    textContent: "アンケート回答",
    onClick: () => { enqBtnClicks += 1; }
  });

  // 残りテストあり科目ではまずテストを1回クリック（アンケ行ありでも確認）
  const withTestToken = "tab-with-test";
  const envWithTest = setupHarness({
    route: "profile",
    settings: { profileQuestionnaireCheckAll: false },
    courseContext: "憲法総論",
    courseLinks: [{ index: 0, label: "憲法総論" }, { index: 1, label: "民法総則" }],
    courseTopCounts: [{ course: "憲法総論", button: "テスト", remaining: 1, total: 2, hasBadge: true }],
    testButtons: [testBtn],
    enqButtons: [enqBtn],
    enqRows: 1,
    initialStore: {
      "unipa.update.wizard": {
        active: true,
        tabToken: withTestToken,
        stepIndex: 1,
        steps: [
          { route: "questionnaires", label: "アンケート" },
          { route: "profile", label: "クラスプロファイル" },
          { route: "portal", label: "ホーム" }
        ],
        completed: { questionnaires: new Date().toISOString() }
      },
      "unipa.questionnaire.entries": { entries: [], fetchedAt: new Date().toISOString() },
      "unipa.profile.course-state": { lastRunId: "", enqMode: true, runVisited: [], courses: {} }
    }
  });
  envWithTest.session.setItem("unipa.update.wizard.tab-token", withTestToken);
  await envWithTest.wizard.resume();
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(testBtnClicks, 1, "未受験テスト残あり科目ではテストボタンをクリックすること");
  await envWithTest.wizard.stop();

  // 残り0件科目ではテストボタンを叩かず余計な遅延を入れない
  testBtnClicks = 0;
  const noTestToken = "tab-no-test";
  const envNoTest = setupHarness({
    route: "profile",
    settings: { profileQuestionnaireCheckAll: false },
    courseContext: "民法総則",
    courseLinks: [{ index: 0, label: "民法総則" }],
    courseTopCounts: [{ course: "民法総則", button: "テスト", remaining: 0, total: 0, hasBadge: false }],
    testButtons: [testBtn],
    enqRows: 1,
    initialStore: {
      "unipa.update.wizard": {
        active: true,
        tabToken: noTestToken,
        stepIndex: 1,
        steps: [
          { route: "questionnaires", label: "アンケート" },
          { route: "profile", label: "クラスプロファイル" },
          { route: "portal", label: "ホーム" }
        ],
        completed: { questionnaires: new Date().toISOString() }
      },
      "unipa.questionnaire.entries": { entries: [], fetchedAt: new Date().toISOString() },
      "unipa.profile.course-state": { lastRunId: "", enqMode: true, runVisited: [], courses: {} }
    }
  });
  envNoTest.session.setItem("unipa.update.wizard.tab-token", noTestToken);
  await envNoTest.wizard.resume();
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(testBtnClicks, 0, "テスト残0科目ではテストボタンをクリックしないこと");
  await envNoTest.wizard.stop();
});

test("scanCurrentPage: rescan の非同期保存を待ってから次ステップへ遷移する", async () => {
  let rescanFinished = false;
  let routeActivatedAtFinished = null;
  const env = setupHarness({
    route: "questionnaires",
    onRescan: async () => {
      await new Promise((r) => setTimeout(r, 40));
      rescanFinished = true;
    },
    onActivateRoute: async () => {
      routeActivatedAtFinished = rescanFinished;
      return { ok: true };
    },
    initialStore: {
      "unipa.update.wizard": {
        active: true,
        tabToken: "default",
        stepIndex: 0,
        steps: [{ route: "questionnaires", label: "アンケート" }, { route: "portal", label: "ホーム" }],
        completed: {}
      }
    }
  });
  env.session.setItem("unipa.update.wizard.tab-token", "default");
  await env.wizard.resume();
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(routeActivatedAtFinished, true, "rescan() の保存完了を待ってから次画面遷移を実行すること");
  await env.wizard.stop();
});

test("openAnswerDirect: courseMap が空でも entry.lessonName が分かれば直行遷移できる", async () => {
  const activated = [];
  const env = setupHarness({
    route: "portal",
    onActivateRoute: async (r) => {
      activated.push(r);
      return { ok: true };
    },
    initialStore: {
      "unipa.questionnaire.entries": {
        entries: [
          { id: "q-with-lesson", title: "授業評価アンケート", lessonName: "法学概論", status: "unanswered" }
        ]
      },
      "unipa.questionnaire.course-map": {}
    }
  });
  const ok = await env.wizard.openAnswerDirect({ id: "q-with-lesson", title: "授業評価アンケート", lessonName: "法学概論", status: "unanswered" });
  assert.equal(ok, true, "entry.lessonName から科目直行が開始できること");
  assert.equal(env.getStore()["unipa.direct.nav"]?.course, "法学概論");
});

test("クラスプロファイル巡回: テスト遷移先(アンケ行/ボタン無しの画面)で誤って科目を empty 確定しない", async () => {
  let testBtnClicks = 0;
  const testBtn = makeFakeElement("BUTTON", {
    textContent: "テスト 残り 1/1 件",
    onClick: () => { testBtnClicks += 1; }
  });
  const env = setupHarness({
    route: "profile",
    settings: { wizardShowQuestionnaires: false, profileQuestionnaireCheckAll: false },
    courseContext: "憲法総論",
    courseLinks: [{ index: 0, label: "憲法総論" }, { index: 1, label: "経済学" }],
    courseTopCounts: [{ course: "憲法総論", button: "テスト", remaining: 1, total: 1, hasBadge: true }],
    testButtons: [testBtn],
    enqButtons: [],
    enqRows: 0,
    initialStore: {
      "unipa.questionnaire.entries": {
        entries: [{ id: "q-unmapped", title: "憲法アンケート", lessonName: "", status: "unanswered" }],
        fetchedAt: new Date().toISOString()
      },
      "unipa.questionnaire.course-map": {},
      "unipa.profile.course-state": { lastRunId: "run1", enqMode: false, runVisited: [], testChecked: ["憲法総論"], courses: {} },
      "unipa.update.wizard": {
        id: "run1",
        active: true,
        tabToken: "default",
        stepIndex: 0,
        steps: [{ route: "profile", label: "クラスプロファイル" }],
        completed: {}
      }
    }
  });
  env.session.setItem("unipa.update.wizard.tab-token", "default");
  await env.wizard.resume();
  await new Promise((r) => setTimeout(r, 80));
  const savedCourses = env.getStore()["unipa.profile.course-state"]?.courses || {};
  assert.notEqual(savedCourses["憲法総論"]?.status, "empty", "テスト画面等でアンケートボタンも行も確認していない場合は empty に確定しないこと");
  await env.wizard.stop();
});

test("openTestDirect: テスト項目から科目直行 (kind='tests') を開始できる", async () => {
  const env = setupHarness({
    route: "portal",
    onActivateRoute: async () => ({ ok: true }),
    initialStore: {
      "unipa.test.entries": {
        entries: [{ id: "t-dir-1", type: "テスト", title: "期末確認テスト", lessonName: "憲法総論", status: "unsubmitted" }]
      }
    }
  });
  const ok = await env.wizard.openTestDirect?.({ id: "t-dir-1", type: "テスト", title: "期末確認テスト", lessonName: "憲法総論", status: "unsubmitted" });
  assert.equal(ok, true, "openTestDirect で直行状態を開始できること");
  const nav = env.getStore()["unipa.direct.nav"];
  assert.equal(nav?.kind, "tests");
  assert.equal(nav?.course, "憲法総論");
});

test("全科目巡回 (profileQuestionnaireCheckAll=true) では新着バッジ無しのテストボタンも確認する", async () => {
  let testBtnClicks = 0;
  const testBtn = makeFakeElement("BUTTON", {
    textContent: "テスト",
    onClick: () => { testBtnClicks += 1; }
  });
  const checkAllToken = "tab-check-all";
  const env = setupHarness({
    route: "profile",
    settings: { profileQuestionnaireCheckAll: true },
    courseContext: "民法総則",
    courseLinks: [{ index: 0, label: "民法総則" }],
    courseTopCounts: [{ course: "民法総則", button: "テスト", remaining: 0, total: 1, hasBadge: false }],
    testButtons: [testBtn],
    enqRows: 1,
    initialStore: {
      "unipa.update.wizard": {
        active: true,
        tabToken: checkAllToken,
        stepIndex: 1,
        steps: [
          { route: "questionnaires", label: "アンケート" },
          { route: "profile", label: "クラスプロファイル" },
          { route: "portal", label: "ホーム" }
        ],
        completed: { questionnaires: new Date().toISOString() }
      },
      "unipa.questionnaire.entries": { entries: [], fetchedAt: new Date().toISOString() },
      "unipa.profile.course-state": { lastRunId: "", enqMode: true, runVisited: [], courses: {} }
    }
  });
  env.session.setItem("unipa.update.wizard.tab-token", checkAllToken);
  await env.wizard.resume();
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(testBtnClicks, 1, "全科目確認ON時はバッジ無しテストボタンも巡回すること");
  await env.wizard.stop();
});

test("scanCurrentPage: 一覧に複数ページがある場合は ui-paginator-next をめくって全ページ rescan する", async () => {
  let currentPage = 1;
  let rescanPages = [];
  const nextBtn = makeFakeElement("A", {
    className: "ui-paginator-next",
    onClick: () => { currentPage = 2; }
  });
  const env = setupHarness({
    route: "questionnaires",
    onRescan: async () => { rescanPages.push(currentPage); },
    onActivateRoute: async () => ({ ok: true }),
    initialStore: {
      "unipa.update.wizard": {
        active: true,
        tabToken: "default",
        stepIndex: 0,
        steps: [{ route: "questionnaires", label: "アンケート" }, { route: "portal", label: "ホーム" }],
        completed: {}
      }
    }
  });
  globalThis.UnipaExt.scanner.getPaginatorState = () => ({
    currentPage,
    pageCount: 2,
    hasMultiplePages: true,
    nextButton: currentPage < 2 ? nextBtn : null
  });
  env.session.setItem("unipa.update.wizard.tab-token", "default");
  await env.wizard.resume();
  await new Promise((r) => setTimeout(r, 220));
  assert.deepEqual(rescanPages, [1, 2], "1ページ目と2ページ目の両方を順に rescan すること");
  await env.wizard.stop();
});

test("openAssignmentDirect: 課題項目から科目直行 (kind='assignments') を開始でき、一覧到達でループしない", async () => {
  let activeRouteCalls = 0;
  const env = setupHarness({
    route: "portal",
    onActivateRoute: async () => {
      activeRouteCalls += 1;
      return { ok: true };
    }
  });
  const ok = await env.wizard.openAssignmentDirect?.({
    id: "a-dir-1",
    type: "課題",
    title: "期末レポート課題",
    lessonName: "日本法制史",
    status: "unsubmitted"
  });
  assert.equal(ok, true, "openAssignmentDirect で直行状態を開始できること");
  const nav = env.getStore()["unipa.direct.nav"];
  assert.equal(nav?.kind, "assignments");
  assert.equal(nav?.course, "日本法制史");
  assert.equal(activeRouteCalls >= 1, true, "クラスプロファイル遷移が要求されること");

  // 既に一覧ページ(questionnaires)に到達済みで対象題名が見当たらない場合も、無限リトライせず状態をクリアすること
  const qEnv = setupHarness({
    route: "questionnaires",
    onActivateRoute: async () => {
      throw new Error("一覧到達後に別画面へ再遷移してはならない");
    },
    initialStore: {
      "unipa.direct.nav": {
        active: true,
        tabToken: "default",
        phase: "to-profile",
        kind: "questionnaires",
        course: "教育学",
        title: "存在しないアンケート",
        deadline: Date.now() + 60000
      }
    }
  });
  qEnv.session.setItem("unipa.update.wizard.tab-token", "default");
  await qEnv.wizard.resume();
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(qEnv.getStore()["unipa.direct.nav"] ?? null, null, "一覧到達時に無限遷移せず直行状態を解除すること");
  await qEnv.wizard.stop();
});
