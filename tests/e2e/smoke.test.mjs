// e2e: 拡張を Playwright 制御のブラウザで読み込み、実際に動いているかを確認する。
// 偽の K-SMAPY ページを context.route で返すため、ログイン不要で決定的に動く
// (content script は URL 一致で注入されるので、本物と同じ manifest 読込順・storage で走る)。
// 使い方: npm run test:e2e
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { launchBrowser, waitForServiceWorker } from "./browser.mjs";

const FAKE_URL = "https://ksmapy.kokugakuin.ac.jp/__e2e__/portal";
const FAKE_PORTAL = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>K-SMAPY e2e</title>
<style>#portalDate .dateDisp { text-shadow: rgb(238, 238, 238) 1px 1px 0, rgb(112, 112, 112) 2px 2px 0; }</style>
</head><body>
<div id="portalDate"><p><span class="dateDisp" id="e2e-date">2026/10/22(木)</span></p></div>
<div id="portalLessonList"><div class="lessonMain">
  <div class="lessonTitle">木曜 芸術学B</div>
  <ul><li><span class="signPortal">課題</span><span class="textTitle">第3回レポート</span><span class="textDate">2099/11/02 23:59</span></li></ul>
  <div class="lessonKeijiArea">
    <p>第3回レポートを提出すること 期限：2099/11/02 23:59</p>
    <p>コメントペーパーの提出 期限：2099/12/24 23:59</p>
    <p>第4回小テスト 2099/11/05 23:59</p>
  </div>
</div></div>
<div data-unipa-extension="true"><button class="unipa-button" id="e2e-button" type="button">ボタン</button><button class="unipa-button is-primary" id="e2e-button-primary" type="button">主ボタン</button><span class="unipa-tab is-active" id="e2e-tab">タブ</span></div>
<article class="unipa-task-card" id="e2e-task"><h4 class="unipa-task-card__title">課題</h4></article>
<div class="unipa-dashboard" id="e2e-surface"></div>
<button class="ui-button" id="e2e-ui-button" type="button">公式ボタン</button>
<div class="ui-dialog" id="e2e-ui-dialog">公式ダイアログ</div>
<input class="ui-inputfield" id="e2e-ui-input" type="text">
<div id="headerForm"><header><a href="#"><img id="e2e-header-logo" src="https://ksmapy.kokugakuin.ac.jp/img/upLogo.png" width="120" height="40" alt="logo"><img id="e2e-upex-logo" src="https://ksmapy.kokugakuin.ac.jp/errpage/upex-logo.gif" width="300&quot;" height="40" alt="logo"></a></header><nav><a class="headerBtn" href="#">設定</a></nav></div>
<aside class="unipa-update-wizard" id="e2e-wizard" data-unipa-extension="true">更新ウィザード</aside>
<div id="funcForm:remainingTimeArea"><span id="fake-dispTestTime">00:02</span></div>
<script>
  // 実ページ (Jga00703.xhtml) の回答時間制限タイマーを模した再現スクリプト
  var testTimeUseFlg = true;
  var testTimeLimitSec = 2;
  var remainingTestSec = 2;
  var useTestSec = 0;
  var useTestSecFirst = 0;
  var testStartTimeSec = Math.floor(new Date().getTime() / 1000);
  var interval;
  function submitAns() { window.__autoSubmitted = true; }
  function setRemainingTime() {
    if (testTimeUseFlg && !interval) {
      if (remainingTestSec <= 0) { submitAns(); return; }
      useTestSec = remainingTestSec;
      useTestSecFirst = useTestSec;
      interval = setInterval(removeTime, 1000);
    }
  }
  function removeTime() {
    useTestSec = useTestSecFirst - (Math.floor(new Date().getTime() / 1000) - testStartTimeSec);
    if (useTestSec <= 0) { submitAns(); clearInterval(interval); }
    dispTestTime();
  }
  function dispTestTime() {
    document.getElementById("fake-dispTestTime").textContent = "00:0" + Math.max(0, useTestSec);
  }
  document.addEventListener("DOMContentLoaded", function () { setRemainingTime(); });
</script>
<script>
  // 公式ページと同じ症状 (PrimeFaces 未定義で ajax を呼ぶ) を再現する
  window.__fakePrimeFaces = null;
  try { window.__fakePrimeFaces.ajax(); } catch (e) { window.__otherError = e.message; }
<</script>
</body></html>`;

// submitAns の初回定義が代入形式のページ (document_start のaccessor trapが残る経路)
const FAKE_TIMER_ASSIGN_URL = "https://ksmapy.kokugakuin.ac.jp/__e2e__/timer-assign";
const FAKE_TIMER_ASSIGN = FAKE_PORTAL.replace(
  "function submitAns() { window.__autoSubmitted = true; }",
  "window.submitAns = function () { window.__autoSubmitted = true; };"
);

const FAKE_REAL_LAYOUT_URL = "https://ksmapy.kokugakuin.ac.jp/__e2e__/real-layout";
const FAKE_REAL_LAYOUT = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>K-SMAPY 実測レイアウト再現</title>
<style>
  /* 公式 layout.css / basePortal.css の詳細度と !important を再現 */
  header .loginInfo { color: #000000; display: inline-block; font-size: 14px; }
  header nav li .headerBtn { display: inline-block; height: 54px; width: 54px; text-align: center; }
  header nav li .headerBtn span { display: block; width: 54px; height: 54px; }
  header nav li .headerBtn span:nth-child(1) { background: #999999; border: 1px solid #555555; }
  header nav li .headerBtn span:nth-child(2) { background: #ffffff; border: 1px solid #999999; }
  .ui-widget-content { background: #ffffff; color: #222222; border: 1px solid #cccccc; }
  .portalSub .portalSubDetail { background: #f5f5f5 !important; border: 0; padding: 10px 8px !important; }
  .infoBtn { display: inline-block; width: 66px; text-align: center; }
  .infoIcon { width: 64px; height: 64px; display: inline-block; }
  .newNumber { background: #cc0000; color: #ffffff; border-radius: 50%; display: inline-block; padding: 0 6px; }
  .dispNone { display: none; }
  #portalDate { position: relative; }
  .dateBtnArea { position: absolute; right: 0; top: 0; }
  #mainWrapBottomPortal .ui-button span::before { color: #222222 !important; }
  #funcContent .ui-button-text-only .ui-button-text { padding: .1em .7em !important; }
  .lastweek span::before { content: "E"; margin-right: 3px; position: relative; top: 2px; }
  .ctrl-calendarArea .ui-datepicker-trigger::before { content: "C"; position: absolute; bottom: 0.2em; left: 0.5em; }
  #funcContent .ui-datepicker-trigger.ui-button-icon-only .ui-button-text { padding: 0.1em !important; }
  #portalSchedule1 .myscheduleArea, .myscheduleArea { background: #e2f2f7 !important; }
  #portalSchedule1 .ourscheduleArea, .ourscheduleArea { background: #e5e5e5 !important; }
  .lessonArea { background: #f7f7f7; }
  #portalSupport .ui-tabs-nav .ui-state-active { background: #f5f5f5; }
  footer { background: #eeeeee; color: #333333; padding: 12px 16px; }
</style>
</head><body>
<div id="headerForm">
  <header>
    <h1><a href="#"><img id="e2e-real-uplogo" src="https://ksmapy.kokugakuin.ac.jp/__e2e__/upLogo.png" width="160" height="36" alt="logo"></a></h1>
    <div class="loginInfo"><span id="e2e-real-login-text">テスト太郎（学生）</span></div>
    <nav>
      <ul>
        <li><a id="e2e-real-header-focus-anchor" href="#">先頭</a></li>
        <li><a id="e2e-real-header-setting" class="ui-link ui-widget headerBtn" href="#"><span><img src="https://ksmapy.kokugakuin.ac.jp/__e2e__/hmenuSetting.png" alt="setting"><br>setting</span><span><img src="https://ksmapy.kokugakuin.ac.jp/__e2e__/hmenuSetting.png" alt="setting"><br>setting</span></a></li>
      </ul>
    </nav>
  </header>
</div>
<div id="mainWrapBottomPortal"><div id="funcContent">
  <div id="portalDate">
    <p><span class="dateDisp" id="e2e-real-datedisp" style="font-size: 30px;">2026/10/07(水)</span></p>
    <span class="dateBtnArea">
      <button id="e2e-real-lastweek" type="button" class="ui-button ui-widget ui-state-default ui-corner-all ui-button-text-only lastweek"><span class="ui-button-text ui-c">前週</span></button>
      <button id="e2e-real-dispnone" type="button" class="ui-button ui-widget ui-state-default ui-corner-all ui-button-text-only dispNone"><span class="ui-button-text ui-c">非表示</span></button>
    </span>
    <span class="ctrl-calendarArea">
      <button id="e2e-real-cal-trigger" type="button" class="ui-datepicker-trigger ui-button ui-widget ui-state-default ui-corner-all ui-button-icon-only"><span class="ui-button-text">ui-button</span></button>
    </span>
  </div>
  <div class="portalSub">
    <div id="e2e-real-subdetail" class="ui-panel ui-widget ui-widget-content portalSubDetail">
      <div id="e2e-real-infobtn-keiji" class="ui-panel ui-widget ui-widget-content infoBtn"><span id="e2e-real-icon-keiji" class="infoIcon infoKeiji"></span><span>掲示</span><span id="e2e-real-newnumber" class="newNumber">3</span></div>
      <div id="e2e-real-infobtn-timetable" class="ui-panel ui-widget ui-widget-content infoBtn"><span id="e2e-real-icon-timetable" class="infoIcon infoTimetable"></span><span>時間割</span></div>
      <div id="e2e-real-infobtn-cp" class="ui-panel ui-widget ui-widget-content infoBtn"><span id="e2e-real-icon-cp" class="infoIcon infoClassprofile"></span><span>CP</span></div>
    </div>
  </div>
  <div id="portalSchedule1">
    <div id="e2e-real-myschedule" class="ui-panel ui-widget ui-widget-content myscheduleArea">個人予定</div>
    <div id="e2e-real-ourschedule" class="ui-panel ui-widget ui-widget-content ourscheduleArea">学内予定</div>
  </div>
  <div id="portalSchedule2">
    <div id="e2e-real-lesson-plain" class="ui-panel ui-widget ui-widget-content lessonArea">未着色講義</div>
    <div id="e2e-real-lesson-colored" class="ui-panel ui-widget ui-widget-content lessonArea unipa-course-colored" style="--unipa-course-soft: rgb(25, 65, 95); background-color: var(--unipa-course-soft);">着色講義</div>
  </div>
  <div id="portalSupport">
    <ul class="ui-tabs-nav"><li id="e2e-real-support-active-tab" class="ui-state-active"><a href="#">掲示</a></li></ul>
  </div>
</div></div>
<footer id="e2e-real-footer"><span class="footerInfo">テスト大学ポータル</span></footer>
</body></html>`;

// クラスプロファイル画面 (左パネルの自動展開) の偽ページ。
const FAKE_PROFILE = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>K-SMAPY e2e profile</title></head><body>
<div class="cpTopArea">テスト科目</div>
<div id="funcLeftContent">
  <div class="ui-accordion">
    <div class="ui-accordion-header" id="e2e-accordion">水曜</div>
    <div class="ui-accordion-content" id="e2e-accordion-content" style="display:none">本文</div>
  </div>
  <div class="yobiContArea">
    <div class="ui-panel-titlebar"><span class="ui-panel-titlebar-icon" id="e2e-yobi-icon"></span>火曜オンデマンド</div>
    <div class="ui-panel-content" id="e2e-yobi-content" style="display:none">本文</div>
  </div>
</div>
<script>
  // 公式と同じく見出し/トグラーのクリックで開閉する
  document.getElementById("e2e-accordion").addEventListener("click", () => {
    const c = document.getElementById("e2e-accordion-content");
    c.style.display = c.style.display === "none" ? "block" : "none";
  });
  document.getElementById("e2e-yobi-icon").addEventListener("click", () => {
    const c = document.getElementById("e2e-yobi-content");
    c.style.display = c.style.display === "none" ? "block" : "none";
  });
</script>
</body></html>`;

// Jga007 テスト画面（コピペ・選択・右クリック禁止再現）の偽ページ。
const FAKE_TEST_COPY_URL = "https://ksmapy.kokugakuin.ac.jp/__e2e__/test-copy";
const FAKE_TEST_COPY = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>K-SMAPY e2e テスト画面</title>
<style>
  .quePanel, .queContentPanel, .ansTextArea { user-select: none; -webkit-user-select: none; }
</style>
</head><body>
<div class="quePanel" oncopy="return false" oncontextmenu="return false" onselectstart="return false">
  <div class="queContentPanel" id="e2e-test-question" oncopy="return false">第1問：以下の文章を選択してコピーできること。</div>
  <textarea class="ansTextArea" id="e2e-test-textarea" onpaste="return false" oncopy="return false"></textarea>
</div>
<script>
  function stopCopyPasteCut() {
    const area = document.getElementById("e2e-test-textarea");
    ["copy", "paste", "cut", "drop"].forEach((ev) => {
      area.addEventListener(ev, (e) => e.preventDefault());
    });
  }
  function removeClipboardData() { window.__clipboardCleared = (window.__clipboardCleared || 0) + 1; }
  function stopPrntScr() { window.__prntScrStopped = (window.__prntScrStopped || 0) + 1; }
  ["contextmenu", "dragstart", "selectstart"].forEach((ev) => {
    document.addEventListener(ev, (e) => e.preventDefault());
  });
  document.addEventListener("DOMContentLoaded", () => { stopCopyPasteCut(); });
</script>
</body></html>`;

let context;
let sw;
let extensionId;
// テストは偽ページで実データを書くため、プロファイルの実データを退避して復元する
// (このプロファイルは実サイト検証にも使うため、偽の課題を残さない)。
const MANAGED_KEYS = [
  "unipa.deadline.entries",
  "unipa.bulletin.entries",
  "unipa.lesson.bulletins",
  "unipa.enrolled.courses",
  "unipa.assignment.details",
  "submittedCache",
  "ksmappyon.update.notice",
  "ksmappyon.install.meta",
  "ksmappyon.install.spotlight",
  "ksmappyon.license.state",
  "unipa.settings",
  "unipa.custom.bg-image"
];
const E2E_PRO_LICENSE = {
  status: "active",
  keyMasked: "****-E2E1",
  plan: "Pro",
  provider: "test",
  verifiedAt: new Date().toISOString(),
  expiresAt: ""
};
let managedSnapshot = null;

async function evalStorage(fn, arg) {
  const existing = context.serviceWorkers()[0];
  if (existing) {
    sw = existing;
    try {
      return await sw.evaluate(fn, arg);
    } catch (_error) {}
  }
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/src/popup/popup.html`);
  try {
    return await page.evaluate(fn, arg);
  } finally {
    await page.close();
  }
}

before(async () => {
  context = await launchBrowser();
  sw = await waitForServiceWorker(context, 15000);
  extensionId = new URL(sw.url()).host;
  const warmup = await context.newPage();
  await warmup.goto(`chrome-extension://${extensionId}/src/popup/popup.html`);
  await warmup.evaluate(() => chrome.runtime.sendMessage({ type: "UNIPA_SETTINGS_CHANGED" })).catch(() => null);
  sw = context.serviceWorkers()[0] || sw;
  await warmup.close();
  managedSnapshot = await evalStorage((keys) => chrome.storage.local.get(keys), MANAGED_KEYS);
  await evalStorage((proLicense) => chrome.storage.local.get("unipa.settings").then((bag) =>
    chrome.storage.local.set({
      "unipa.settings": {
        ...(bag?.["unipa.settings"] || {}),
        customThemeEnabled: false,
        customBgEnabled: false,
        customBgAutoThemeEnabled: false
      },
      "ksmappyon.license.state": proLicense
    }).then(() => chrome.storage.local.remove(["unipa.custom.bg-image", "ksmappyon.install.spotlight"]))
  ), E2E_PRO_LICENSE);
const E2E_PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);

  await context.route("https://ksmapy.kokugakuin.ac.jp/**", (route) => {
    const url = route.request().url();
    if (url.endsWith("/img/upLogo.png") || url.endsWith("/errpage/upex-logo.gif")) {
      return route.fulfill({ status: 200, contentType: "image/png", body: E2E_PIXEL_PNG });
    }
    if (!url.includes("/__e2e__/")) return route.fallback();
    if (url.endsWith(".png")) {
      return route.fulfill({ status: 200, contentType: "image/png", body: E2E_PIXEL_PNG });
    }
    const body = url.includes("profile")
      ? FAKE_PROFILE
      : url.includes("test-copy")
        ? FAKE_TEST_COPY
      : url.includes("timer-assign")
        ? FAKE_TIMER_ASSIGN
      : url.includes("real-layout")
        ? FAKE_REAL_LAYOUT
        : FAKE_PORTAL;
    return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body });
  });
});

after(async () => {
  if (context && managedSnapshot !== null) {
    await evalStorage(({ keys, snapshot }) => {
      const restore = {};
      const missing = [];
      keys.forEach((key) => {
        if (Object.prototype.hasOwnProperty.call(snapshot, key)) restore[key] = snapshot[key];
        else missing.push(key);
      });
      return chrome.storage.local.set(restore).then(() => (missing.length ? chrome.storage.local.remove(missing) : null));
    }, { keys: MANAGED_KEYS, snapshot: managedSnapshot }).catch(() => null);
  }
  await context?.close().catch(() => {});
});

const storageGet = (key) => evalStorage((k) => chrome.storage.local.get(k).then((bag) => bag[k]), key);
const storageSet = (items) => evalStorage((value) => chrome.storage.local.set(value), items);
const storageRemove = (key) => evalStorage((k) => chrome.storage.local.remove(k), key);

async function openFakePortal({ url = FAKE_URL, init } = {}) {
  const page = await context.newPage();
  if (init) await init(page);
  await page.goto(url);
  // applySettings 完了の目印 (themeMode は early_ux が先行付与するため、main.js 側の extensionEnabled も待つ)
  await page.waitForFunction(
    () => document.documentElement.dataset.unipaThemeMode && document.documentElement.dataset.unipaExtensionEnabled,
    null,
    { timeout: 15000 }
  );
  return page;
}

// ロゴが「一会でも」差し替え前/非表示で描画されたかを記録する (ちらつき検証用)。
// 記録は init script から行い、ページがDOMDice{div>Parsesする前からの状態を拾う。
async function trackLogoStates(page, id = "e2e-upex-logo") {
  await page.addInitScript((targetId) => {
    window.__logoTrace = [];
    const record = () => {
      const img = document.getElementById(targetId);
      if (!img) return;
      const entry = {
        src: img.getAttribute("src") || "",
        replaced: img.dataset?.unipaLogoReplaced === "true",
        hidden: getComputedStyle(img).visibility === "hidden"
      };
      const last = window.__logoTrace[window.__logoTrace.length - 1];
      if (!last || last.src !== entry.src || last.replaced !== entry.replaced || last.hidden !== entry.hidden) {
        window.__logoTrace.push(entry);
      }
    };
    new MutationObserver(record).observe(document, { childList: true, subtree: true, attributes: true });
  }, id);
}

test("service worker が起動する", () => {
  assert.ok(sw, "拡張の service worker が起動しません (--load-extension が無視された可能性があります)");
  assert.ok(sw.url().includes("src/background/service_worker.js"), `service worker URL が不正です: ${sw.url()}`);
});

test("content script が注入され、DADS標準のフラット/角丸(影なし・8px/12px)が効く", async (t) => {
  const saved = await storageGet("unipa.settings");
  t.after(async () => { await storageSet({ "unipa.settings": saved || {} }); });
  await storageSet({ "unipa.settings": { ...(saved || {}), extensionEnabled: true, themeMode: "light" } });
  const page = await openFakePortal();
  t.after(async () => { await page.close().catch(() => {}); });
  const state = await page.evaluate(() => {
    const html = document.documentElement;
    const button = getComputedStyle(document.getElementById("e2e-button"));
    const tab = getComputedStyle(document.getElementById("e2e-tab"));
    return {
      active: html.classList.contains("unipa-ext-active"),
      theme: html.dataset.unipaTheme ?? null,
      primary: getComputedStyle(html).getPropertyValue("--unipa-primary").trim(),
      buttonRadius: button.borderTopLeftRadius,
      buttonShadow: button.boxShadow,
      tabShadow: tab.boxShadow,
      taskRadius: getComputedStyle(document.getElementById("e2e-task")).borderTopLeftRadius,
      uiButtonRadius: getComputedStyle(document.getElementById("e2e-ui-button")).borderTopLeftRadius,
      uiButtonShadow: getComputedStyle(document.getElementById("e2e-ui-button")).boxShadow,
      uiDialogShadow: getComputedStyle(document.getElementById("e2e-ui-dialog")).boxShadow,
      wizardRadius: getComputedStyle(document.getElementById("e2e-wizard")).borderTopLeftRadius,
      wizardShadow: getComputedStyle(document.getElementById("e2e-wizard")).boxShadow
    };
  });
  await page.close();
  assert.equal(state.active, true, "html.unipa-ext-active が無い (content script 未注入)");
  assert.equal(state.theme, null, "廃止済みの data-unipa-theme 属性が付かないこと");
  assert.equal(state.primary, "#0017c1", "theme.css の DADS トークンが効いていない");
  assert.equal(state.buttonRadius, "8px", "ボタンに DADS 標準角丸 (8px) が付いていること");
  assert.equal(state.buttonShadow, "none");
  assert.equal(state.tabShadow, "none", "選択タブの下線影が残っている");
  assert.equal(state.taskRadius, "8px", "課題カードに DADS 標準角丸 (8px) が付いていること");
  assert.notEqual(state.uiButtonRadius, "999px", "公式ボタンにピル角丸(999px)が付かないこと");
  assert.equal(state.uiButtonShadow, "none", "公式ボタンの影が残っている (マット)");
  assert.equal(state.uiDialogShadow, "none", "公式ダイアログの影が残っている (マット)");
  assert.equal(state.wizardRadius, "12px", "更新ウィザードに DADS コンテナ角丸 (12px) が付いていること");
  assert.equal(state.wizardShadow, "none", "更新ウィザードに影が残っている (マット)");
});

test("テーマと等幅フォントは document_start から効く (DOMContentLoaded時点で反映済み)", async (t) => {
  const saved = await storageGet("unipa.settings");
  t.after(async () => { await storageSet({ "unipa.settings": saved || {} }); });
  await storageSet({ "unipa.settings": { ...(saved || {}), extensionEnabled: true, themeMode: "dark", monospaceFontEnabled: true } });
  const page = await openFakePortal({
    init: (p) => p.addInitScript(() => {
      window.__modeAtReady = null;
      window.__monoAtReady = null;
      document.addEventListener("DOMContentLoaded", () => {
        window.__modeAtReady = document.documentElement.dataset.unipaThemeMode ?? null;
        window.__monoAtReady = document.documentElement.dataset.unipaMonospace ?? null;
      });
    })
  });
  const state = await page.evaluate(() => ({
    modeAtReady: window.__modeAtReady,
    monoAtReady: window.__monoAtReady,
    modeNow: document.documentElement.dataset.unipaThemeMode ?? null,
    monoNow: document.documentElement.dataset.unipaMonospace ?? null
  }));
  await page.close();
  assert.equal(state.modeAtReady, "dark", "DOMContentLoaded時点でダーク属性が先行適用されていない");
  assert.equal(state.monoAtReady, "true", "DOMContentLoaded時点で等幅フォント属性が先行適用されていない");
  assert.equal(state.modeNow, "dark");
  assert.equal(state.monoNow, "true");
});

test("ロゴ差し替え: 公式ロゴを拡張画像へ (停止画面は添付画像・比率保持) + 設定ボタン", async (t) => {
  const saved = await storageGet("unipa.settings");
  t.after(async () => { await storageSet({ "unipa.settings": saved || {} }); });
  await storageSet({
    "unipa.settings": { ...(saved || {}), replaceHeaderLogoEnabled: true, showHeaderActionButtons: true }
  });
  const page = await openFakePortal({ init: trackLogoStates });
  const state = await page.evaluate(() => {
    const stop = document.getElementById("e2e-upex-logo");
    const rect = stop?.getBoundingClientRect();
    return {
      logoReplaced: stop?.dataset?.unipaLogoReplaced === "true",
      logoSrc: stop?.getAttribute("src") || "",
      logoHidden: stop ? getComputedStyle(stop).visibility : "",
      headerLogoSrc: document.getElementById("e2e-header-logo")?.getAttribute("src") || "",
      stopWidth: stop?.getAttribute("width") || "",
      stopHeight: stop?.getAttribute("height") ?? null,
      stopBox: rect ? { w: Math.round(rect.width), h: Math.round(rect.height) } : null,
      settingsButton: Boolean(document.getElementById("unipa-ksmappyon-settings-button")),
      trace: window.__logoTrace || []
    };
  });
  await page.close();
  assert.equal(state.logoReplaced, true, "公式ロゴ (upex-logo.gif) が拡張のヘッダー画像に差し替わっていない");
  assert.ok(state.logoSrc.startsWith("chrome-extension://") && state.logoSrc.includes("k-smappyonheader.png"), `停止画面の差し替え先が不正: ${state.logoSrc}`);
  assert.equal(state.logoHidden, "visible", "差し替え済みロゴが非表示のまま (隠しCSSが解除されていない)");
  assert.ok(state.headerLogoSrc.includes("icons/upLogo.png"), `ヘッダーロゴの差し替え先が不正: ${state.headerLogoSrc}`);
  assert.equal(state.stopWidth, "300", "停止画面の差し替え画像の幅が 元の指定 (300) になっていない");
  assert.equal(state.stopHeight, null, "停止画面の差し替え画像に height が残ってる (比率が崩れる)");
  assert.ok(state.stopBox && Math.abs(state.stopBox.w / state.stopBox.h - 1409 / 302) < 0.05, `表示比率が添付画像と違う: ${JSON.stringify(state.stopBox)}`);
  assert.equal(state.settingsButton, true, "ヘッダーに設定ボタンが挿入されていない");
  // 差し替え前の公式ロゴが「一瞬でも見えた」ら失敗 (非表示のまま差し替えられたこと)
  const leaked = state.trace.filter((entry) => entry.src.includes("upex-logo.gif") && entry.hidden === false);
  assert.equal(leaked.length, 0, `差し替え前の公式ロゴが可視状態になった: ${JSON.stringify(leaked)}`);
});

test("ロゴ差し替えOFF: ヘッダーロゴは差し替えず・隠しもしない (停止画面の画像は常に差し替え)", async (t) => {
  const saved = await storageGet("unipa.settings");
  t.after(async () => { await storageSet({ "unipa.settings": saved || {} }); });
  await storageSet({ "unipa.settings": { ...(saved || {}), replaceHeaderLogoEnabled: false } });
  // 実運用と同じく「設定変更→ページを開く→次のページで反映」を再現する
  // (1枚目のページで拡張が設定スナップショットを保存する)
  const warmup = await openFakePortal();
  await warmup.close();
  const page = await openFakePortal({ init: (p) => trackLogoStates(p, "e2e-header-logo") });
  const state = await page.evaluate(() => {
    const header = document.getElementById("e2e-header-logo");
    const stop = document.getElementById("e2e-upex-logo");
    return {
      headerReplaced: header?.dataset?.unipaLogoReplaced === "true",
      headerSrc: header?.getAttribute("src") || "",
      headerVisible: header ? getComputedStyle(header).visibility : "",
      stopReplaced: stop?.dataset?.unipaLogoReplaced === "true",
      stopSrc: stop?.getAttribute("src") || "",
      trace: window.__logoTrace || []
    };
  });
  await page.close();
  assert.equal(state.headerReplaced, false, "設定OFFなのにヘッダーロゴが差し替えられている");
  assert.ok(state.headerSrc.includes("upLogo.png"), `設定OFFなのにヘッダーロゴのsrcが変わっている: ${state.headerSrc}`);
  assert.equal(state.headerVisible, "visible", "設定OFFなのにヘッダーロゴが非表示のまま (隠しCSSが解除されていない)");
  // 停止画面の意匠画像は設定と独立で常に差し替える
  assert.equal(state.stopReplaced, true, "停止画面の画像が差し替えられていない");
  assert.ok(state.stopSrc.includes("k-smappyonheader.png"), `停止画面の差し替え先が不正: ${state.stopSrc}`);
  // OFF設定ではヘッダーロゴが「一会でも」差し替え/非表示にならない
  const touched = state.trace.filter((entry) => entry.replaced === true || entry.hidden === true);
  assert.equal(touched.length, 0, `設定OFFなのにヘッダーロゴが差し替え/非表示になった: ${JSON.stringify(touched)}`);
});

test("早期適用: 動的に追加された科目行が即座に色付けされる (待ち時間なし)", async () => {
  const page = await openFakePortal();
  const state = await page.evaluate(async () => {
    const host = document.createElement("div");
    host.id = "portalCont";
    document.body.appendChild(host);
    const card = document.createElement("div");
    card.className = "lessonArea";
    card.id = "e2e-late-card";
    card.innerHTML = '<div class="lessonHead"><span class="period">月1</span></div><div class="lessonTitle">美術史</div>';
    host.appendChild(card);
    // 1tick だけ待つ (300ms デバウンスの適用ならまだ色が付かない)
    await new Promise((resolve) => setTimeout(resolve, 0));
    return {
      colored: card.classList.contains("unipa-course-colored"),
      border: card.style.getPropertyValue("--unipa-course-border"),
      weekday: Boolean(card.querySelector(".period")?.classList.contains("unipa-weekday-colored"))
    };
  });
  await page.close();
  assert.equal(state.colored, true, "動的追加された授業カードに科目色が付いていない (描画前に適用されていない)");
  assert.ok(state.border, "科目色の変数が設定されていない");
  assert.equal(state.weekday, true, "曜日バッジに色が付いていない");
});

test("PrimeFaces未定義エラーはコンソールに出さない (他エラーは残る)", async () => {
  const page = await context.newPage();
  const consoleErrors = [];
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
  await page.goto(FAKE_URL);
  await page.waitForTimeout(1500);
  await page.close();
  const primeFacesError = consoleErrors.filter((t) => /reading 'ajax'/.test(t));
  assert.equal(primeFacesError.length, 0, `PrimeFaces未定義エラーがコンソールに出ている: ${primeFacesError.join(" | ")}`);
});

test("system+OS light は自前light・等幅フォントは独立設定(monospaceFontEnabled)で切替できる", async (t) => {
  const saved = await storageGet("unipa.settings");
  t.after(async () => { await storageSet({ "unipa.settings": saved || {} }); });
  await storageSet({ "unipa.settings": { ...(saved || {}), themeMode: "system", monospaceFontEnabled: false } });
  const page = await openFakePortal();
  const state = await page.evaluate(() => ({
    mode: document.documentElement.dataset.unipaThemeMode ?? null,
    mono: document.documentElement.dataset.unipaMonospace ?? null,
    surface: getComputedStyle(document.getElementById("e2e-surface")).backgroundColor,
    bodyFont: getComputedStyle(document.body).fontFamily
  }));
  assert.equal(state.mode, "light", "system (OS light) で mode属性が light になっていない");
  assert.equal(state.mono, null, "既定で等幅フォント属性は付かないこと");
  assert.equal(state.surface, "rgb(242, 242, 242)", "dashboardの面が自前lightトークンになっていない");
  assert.ok(!state.bodyFont.includes("Consolas"), `等幅OFF時はbodyが等幅フォントにならないこと: ${state.bodyFont}`);

  await storageSet({ "unipa.settings": { ...(saved || {}), themeMode: "system", monospaceFontEnabled: true } });
  await page.waitForFunction(() => document.documentElement.dataset.unipaMonospace === "true", null, { timeout: 5000 });
  const monoFont = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
  await page.close();
  assert.ok(monoFont.includes("Consolas"), `等幅ON時にbodyフォントが等幅になっていない: ${monoFont}`);
});

test("自前ダーク: themeMode=dark で面と文字が暗色になる / DR有効時はDR優先で自前ダークを出さない", async (t) => {
  const saved = await storageGet("unipa.settings");
  t.after(async () => { await storageSet({ "unipa.settings": saved || {} }); });
  await storageSet({ "unipa.settings": { ...(saved || {}), themeMode: "dark" } });
  const dark = await openFakePortal();
  const darkState = await dark.evaluate(() => ({
    mode: document.documentElement.dataset.unipaThemeMode ?? null,
    surface: getComputedStyle(document.getElementById("e2e-surface")).backgroundColor,
    color: getComputedStyle(document.getElementById("e2e-surface")).color,
    buttonBg: getComputedStyle(document.getElementById("e2e-button")).backgroundColor
  }));
  await dark.close();
  assert.equal(darkState.mode, "dark", "themeMode=dark で mode属性が dark になっていない");
  assert.equal(darkState.surface, "rgb(18, 20, 26)", "dashboardの面が暗色トークンになっていない");
  assert.equal(darkState.color, "rgb(228, 226, 233)", "dashboardの文字色が暗色トークンになっていない");

  // DR有効時は自前ダークを出さない (DR優先)
  const dr = await openFakePortal();
  await dr.evaluate(() => {
    const style = document.createElement("style");
    style.className = "darkreader";
    style.textContent = "html:not(#darkreader) body #e2e-surface { background: #2b2d42 !important; }";
    document.head.appendChild(style);
  });
  await dr.waitForFunction(() => document.documentElement.dataset.unipaDarkreader === "true", null, { timeout: 5000 });
  const drState = await dr.evaluate(() => ({
    surface: getComputedStyle(document.getElementById("e2e-surface")).backgroundColor
  }));
  await dr.close();
  // DR有効時は自前ダークを出さない (DR の色が勝つ)
  assert.equal(drState.surface, "rgb(43, 45, 66)", "DR有効時にDRの配色が勝っていない (DR優先になっていない)");
});

test("ダークモード時は角丸なし・影なしで効き、テーマ設定欄はdimmedにならない", async (t) => {
  const saved = await storageGet("unipa.settings");
  t.after(async () => { await storageSet({ "unipa.settings": saved || {} }); });
  await storageSet({ "unipa.settings": { ...(saved || {}), themeMode: "dark" } });

  const page = await openFakePortal();
  const state = await page.evaluate(() => ({
    active: document.documentElement.classList.contains("unipa-ext-active"),
    theme: document.documentElement.dataset.unipaTheme ?? null,
    mode: document.documentElement.dataset.unipaThemeMode ?? null,
    surface: getComputedStyle(document.getElementById("e2e-surface")).backgroundColor,
    uiButtonRadius: getComputedStyle(document.getElementById("e2e-ui-button")).borderTopLeftRadius,
    uiButtonShadow: getComputedStyle(document.getElementById("e2e-ui-button")).boxShadow
  }));
  await page.close();

  assert.equal(state.active, true, "dark時にhtml.unipa-ext-activeがdocument_startから付くこと");
  assert.equal(state.theme, null, "廃止済みの data-unipa-theme が付かないこと");
  assert.equal(state.mode, "dark", "darkモードが付くこと");
  assert.equal(state.surface, "rgb(18, 20, 26)", "dark背景トークンが効くこと");
  assert.notEqual(state.uiButtonRadius, "999px", "モダン角丸(999px)にならないこと");
  assert.equal(state.uiButtonShadow, "none", "ダークモードでも公式ボタンの影が削除されること");

  const popup = await context.newPage();
  t.after(async () => { await popup.close().catch(() => {}); });
  await popup.goto(`chrome-extension://${extensionId}/src/popup/popup.html`);
  await popup.waitForSelector("#themeMode", { state: "attached", timeout: 10000 });
  const themeDimmed = await popup.evaluate(() => Boolean(document.getElementById("themeMode")?.closest("label")?.classList.contains("is-dimmed")));
  await popup.close();
  assert.equal(themeDimmed, false, "テーマ行がdimmed扱いにならないこと");
});

test("Dark Reader互換: DR検出で自前pin色を解放し、外部CSSの色が勝つ", async (t) => {
  const saved = await storageGet("unipa.settings");
  t.after(async () => { await storageSet({ "unipa.settings": saved || {} }); });
  await storageSet({ "unipa.settings": { ...(saved || {}), extensionEnabled: true, themeMode: "light" } });
  const page = await openFakePortal();
  await page.evaluate(() => {
    const style = document.createElement("style");
    style.className = "darkreader";
    style.textContent = `html:not(#darkreader) body .unipa-button:not(.is-primary) { background: magenta !important; } html:not(#darkreader) body #e2e-surface { background: #2b2d42 !important; }`;
    document.head.appendChild(style);
  });
  await page.waitForFunction(() => document.documentElement.dataset.unipaDarkreader === "true", null, { timeout: 5000 });
  const state = await page.evaluate(() => ({
    buttonBg: getComputedStyle(document.getElementById("e2e-button")).backgroundColor,
    primaryBg: getComputedStyle(document.getElementById("e2e-button-primary")).backgroundColor,
    tabColor: getComputedStyle(document.getElementById("e2e-tab")).color,
    surface: getComputedStyle(document.getElementById("e2e-surface")).backgroundColor
  }));
  // 撤去すると即座にライトへ戻る
  await page.evaluate(() => {
    document.querySelector("style.darkreader")?.remove();
  });
  await page.waitForFunction(() => !("unipaDarkreader" in document.documentElement.dataset), null, { timeout: 5000 });
  const restored = await page.evaluate(() => ({
    surface: getComputedStyle(document.getElementById("e2e-surface")).backgroundColor,
    primaryBg: getComputedStyle(document.getElementById("e2e-button-primary")).backgroundColor,
    tabColor: getComputedStyle(document.getElementById("e2e-tab")).color
  }));
  await page.close();
  assert.equal(state.buttonBg, "rgb(255, 0, 255)", "自部品の色がDark Reader相当のCSSで上書きできていない");
  assert.equal(state.surface, "rgb(43, 45, 66)", "dashboard面がDark Reader相当のCSSで上書きできていない");
  assert.equal(state.primaryBg, "rgba(0, 0, 0, 0)", "DR下で primary pin が解放されていない (unpin blockが効いていない)");
  assert.notEqual(state.tabColor, "rgb(0, 17, 143)", "DR下でタブの文字色pin (on-primary-soft) が解放されていない (color: unset が効いていない)");
  assert.equal(restored.surface, "rgb(242, 242, 242)", "Dark Reader 撤去後に自前lightに戻っていない");
  assert.equal(restored.primaryBg, "rgb(0, 23, 193)", "Dark Reader 撤去後に primary ボタンの自前色へ戻っていない");
  assert.equal(restored.tabColor, "rgb(0, 17, 143)", "Dark Reader 撤去後にタブの自前文字色へ戻っていない");
});

test("メンテナンス帯(#unipa-maintenance-banner)は廃止済みで生成されない", async () => {
  const page = await openFakePortal();
  const hasBanner = await page.evaluate(() => Boolean(document.getElementById("unipa-maintenance-banner")));
  await page.close();
  assert.equal(hasBanner, false, "実メンテナンス帯バナーが残存している");
});

test("課題取得: badge経路 + fallback行 + 類似重複の統合 (テストは収集しない)", async () => {
  await storageRemove("unipa.deadline.entries");
  const page = await openFakePortal();
  let titles = [];
  const until = Date.now() + 15000;
  while (Date.now() < until) {
    const stored = await storageGet("unipa.deadline.entries");
    const list = Array.isArray(stored) ? stored : stored?.entries || [];
    titles = list.filter((item) => item.lessonName === "木曜 芸術学B").map((item) => item.title).sort();
    if (titles.length) break;
    await page.waitForTimeout(250);
  }
  await page.close();
  assert.deepEqual(titles, ["コメントペーパーの提出", "第3回レポート"]);
});

test("更新案内: 版が変わるとページ内に出て、「後で」で現行版が記録される", async (t) => {
  const saved = await storageGet("unipa.settings");
  t.after(async () => { await storageSet({ "unipa.settings": saved || {} }); });
  await storageSet({ "unipa.settings": { ...(saved || {}), extensionEnabled: true } });
  await storageSet({ "ksmappyon.update.notice": { version: "0.0" } });
  const page = await openFakePortal();
  t.after(async () => { await page.close().catch(() => {}); });
  const card = page.locator("#unipa-update-notice .unipa-update-notice__card");
  await card.waitFor({ timeout: 15000 });
  const look = await card.evaluate((node) => {
    const style = getComputedStyle(node);
    const rootRect = node.closest("#unipa-update-notice")?.getBoundingClientRect();
    const cardRect = node.getBoundingClientRect();
    return {
      shadow: style.boxShadow,
      radius: style.borderTopLeftRadius,
      rootFullScreen: Boolean(rootRect && rootRect.width >= window.innerWidth - 4 && rootRect.height >= window.innerHeight - 4),
      cardWidth: Math.round(cardRect.width),
      title: node.querySelector(".unipa-update-notice__title")?.textContent || "",
      body: node.querySelector(".unipa-update-notice__text")?.textContent || "",
      buttons: Array.from(node.querySelectorAll("button")).map((button) => button.textContent)
    };
  });
  assert.equal(look.shadow, "none");
  assert.equal(look.radius, "12px");
  assert.equal(look.rootFullScreen, true, "更新案内が全画面オーバーレイとして展開されること");
  assert.ok(look.cardWidth >= 500, `全画面案内カードが大きく視認しやすい幅を持つこと (${look.cardWidth}px)`);
  const version = await evalStorage(() => chrome.runtime.getManifest().version);
  assert.equal(look.title, `k-smappyon v${version} に更新されました`, "トーストのバージョンが古い");
  assert.ok(look.body.length > 10, "更新内容の本文が空");
  assert.deepEqual(look.buttons, ["更新履歴を見る", "あとで閉じる"], "トーストのボタンが想定と違う");
  // 「更新履歴を見る」は別ページへ飛ばさずオーバーレイで見る
  await page.getByRole("button", { name: "更新履歴を見る" }).click();
  const overlay = page.locator("#unipa-settings-overlay");
  await overlay.waitFor({ timeout: 10000 });
  const frame = await overlay.evaluate((node) => {
    const el = node.querySelector("iframe");
    return { src: el?.getAttribute("src") || "", title: el?.getAttribute("title") || "" };
  });
  assert.ok(frame.src.includes("welcome.html"), "更新履歴がオーバーレイで開かない");
  assert.ok(frame.src.includes("embed=1"), "更新履歴の埋め込み指定が無い");
  // オーバーレイ内に更新履歴が表示される (別ページへ飛ばさない)
  const notes = page.frameLocator("#unipa-settings-overlay iframe");
  await notes.locator("#currentVersion").waitFor({ timeout: 10000 });
  assert.equal((await notes.locator("#currentVersion").textContent())?.trim(), version, "更新履歴のバージョンが違う");
  assert.ok((await notes.locator("#releaseFeatures li").count()) > 0, "新機能が表示されない");
  await page.getByRole("button", { name: "閉じる" }).first().click();
  await overlay.waitFor({ state: "detached", timeout: 5000 });
  // 更新履歴を開いたらトーストは隠れる (記録は更新履歴側で消える)
  await page.locator("#unipa-update-notice").waitFor({ state: "detached", timeout: 5000 });
  await page.close();
});

test("更新案内: 「後で」でトーストを消して現行版を記録する", async () => {
  await storageSet({ "ksmappyon.update.notice": { version: "0.0" } });
  const version = await evalStorage(() => chrome.runtime.getManifest().version);
  const page = await openFakePortal();
  await page.locator("#unipa-update-notice").waitFor({ timeout: 15000 });
  await page.getByRole("button", { name: "あとで閉じる" }).click();
  await page.locator("#unipa-update-notice").waitFor({ state: "detached" });
  const record = await storageGet("ksmappyon.update.notice");
  await page.close();
  assert.equal(record?.version, version, "「後で」で現行版が記録されない");
});

test("キャッシュ削除: 更新案内がもう一度出る", async (t) => {
  const saved = await storageGet("ksmappyon.update.notice");
  t.after(async () => { await storageSet({ "ksmappyon.update.notice": saved || {} }); });
  const version = await evalStorage(() => chrome.runtime.getManifest().version);
  // 現行版を「見た」状態にしておく (この状態ではトーストが出ない)
  await storageSet({ "ksmappyon.update.notice": { version, dismissedAt: "2026-01-01T00:00:00.000Z" } });

  const popup = await context.newPage();
  t.after(async () => { await popup.close().catch(() => {}); });
  popup.on("dialog", (dialog) => dialog.accept());
  await popup.goto(`chrome-extension://${extensionId}/src/popup/popup.html`);
  await popup.click('[data-popup-tab="behavior"]');
  await popup.click("#clearDataButton");
  await popup.waitForFunction(() => /削除しました/.test(document.getElementById("message")?.textContent || ""), null, { timeout: 10000 });
  const record = await storageGet("ksmappyon.update.notice");
  assert.notEqual(record?.version, version, "更新案内の記録がリセットされていない");
  await popup.close();

  // もう一度ページを開くと更新案内が再表示される
  const page = await openFakePortal();
  const card = page.locator("#unipa-update-notice .unipa-update-notice__card");
  await card.waitFor({ timeout: 15000 });
  const title = await card.evaluate((node) => node.querySelector(".unipa-update-notice__title")?.textContent || "");
  assert.equal(title, `k-smappyon v${version} に更新されました`, "キャッシュ削除後に更新案内が再表示されない");
  await page.close();
});

test("更新履歴画面: 現行バージョンの新機能・修正が表示される", async () => {
  const version = await evalStorage(() => chrome.runtime.getManifest().version);
  // 前バージョン (2.2) を記録したまま更新履歴を開く
  await storageSet({ "ksmappyon.update.notice": { version: "2.2" } });
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/src/welcome/welcome.html?mode=update`);
  await page.waitForFunction(() => document.getElementById("currentVersion")?.textContent, null, { timeout: 10000 });
  const view = await page.evaluate(() => ({
    title: document.getElementById("welcomeTitle")?.textContent || "",
    previous: document.getElementById("previousVersion")?.textContent || "",
    current: document.getElementById("currentVersion")?.textContent || "",
    message: document.querySelector(".release-message")?.textContent || "",
    features: Array.from(document.querySelectorAll("#releaseFeatures li")).map((li) => li.textContent),
    fixes: Array.from(document.querySelectorAll("#releaseFixes li")).map((li) => li.textContent),
    radius: getComputedStyle(document.querySelector(".welcome-card")).borderTopLeftRadius
  }));
  assert.equal(view.current, version, "更新履歴のバージョンが一致しない");
  assert.equal(view.previous, "2.2", "前のバージョンが表示されない");
  assert.ok(view.title.includes(version), "更新履歴のタイトルにバージョンが無い");
  assert.ok(view.message.includes(version), "更新履歴のメッセージにバージョンが無い (リリースノート未登録)");
  assert.equal(view.message.includes("<br>"), false, "リリース文の <br> が文字列として表示されている");
  assert.ok(view.features.length > 0, "新機能が表示されない");
  assert.ok(view.fixes.length > 0, "修正内容が表示されない");
  assert.equal(view.radius, "12px", "更新履歴カードに DADS コンテナ角丸 (12px) が適用されていない");
  await page.close();
});

test("ホーム画面の日付: 公式の凹凸文字 (text-shadow) を落とす", async () => {
  const portal = await openFakePortal();
  const shadow = await portal.evaluate(() => getComputedStyle(document.getElementById("e2e-date")).textShadow);
  assert.equal(shadow, "none", "ホーム画面の日付の影が残っている");
  await portal.close();
});

test("クラスプロファイル: 曜日パネルと左パネルを自動展開する", async (t) => {
  const saved = await storageGet("unipa.settings");
  t.after(async () => { await storageSet({ "unipa.settings": saved || {} }); });
  await storageSet({
    "unipa.settings": {
      ...(saved || {}),
      modernUiEnabled: true,
      classProfileAutoExpandEnabled: true,
      classProfileAutoExpandWed: true,
      classProfileAutoExpandOthers: true
    }
  });
  const page = await context.newPage();
  await page.goto("https://ksmapy.kokugakuin.ac.jp/__e2e__/profile");
  await page.waitForFunction(() => document.getElementById("e2e-accordion-content")?.style.display === "block", null, { timeout: 15000 });
  const state = await page.evaluate(() => ({
    accordion: document.getElementById("e2e-accordion-content")?.style.display,
    yobi: document.getElementById("e2e-yobi-content")?.style.display,
    accordionMark: document.getElementById("e2e-accordion")?.dataset.unipaExpanded,
    yobiMark: document.querySelector(".yobiContArea")?.dataset.unipaExpanded
  }));
  assert.equal(state.accordion, "block", "曜日のアコーディオンが開いていない");
  assert.equal(state.yobi, "block", "左パネルの曜日パネルが開いていない");
  assert.equal(state.accordionMark, "true", "展開印が付いていない");
  await page.close();
});

test("popup: 等幅フォント切替がページ側へ即時反映され、設定画面の見た目を崩さない", async (t) => {
  const saved = await storageGet("unipa.settings");
  t.after(async () => { await storageSet({ "unipa.settings": saved || {} }); });
  await storageSet({ "unipa.settings": { ...(saved || {}), extensionEnabled: true, monospaceFontEnabled: false } });
  const portal = await openFakePortal();
  const popup = await context.newPage();
  t.after(async () => {
    await popup.close().catch(() => {});
    await portal.close().catch(() => {});
  });
  await popup.goto(`chrome-extension://${extensionId}/src/popup/popup.html`);
  await popup.waitForFunction(() => Boolean(document.body.dataset.unipaThemeMode));
  const look = await popup.evaluate(() => {
    const style = getComputedStyle(document.querySelector(".settings-section"));
    const tab = getComputedStyle(document.querySelector('.panel-tabs button[aria-selected="true"]'));
    const logo = document.querySelector(".brand-logo");
    return {
      shadow: style.boxShadow,
      radius: style.borderTopLeftRadius,
      tabShadow: tab.boxShadow,
      font: getComputedStyle(document.body).fontFamily,
      logo: logo ? { w: Math.round(logo.getBoundingClientRect().width), h: Math.round(logo.getBoundingClientRect().height) } : null
    };
  });
  assert.equal(look.shadow, "none");
  assert.equal(look.tabShadow, "none", "選択タブの発光影が残っている");
  assert.notEqual(look.radius, "4px", ".shell * の 4px 固定に負けて角丸が効いていない");
  assert.ok(look.font.includes("unipa_pc"), `設定画面のフォントが公式と違う: ${look.font}`);
  assert.ok(look.logo && look.logo.w > 40 && look.logo.h > 8, "見出しがヘッダー画像になっていない");

  // 独立した等幅フォントトグルを切り替えるとページ側へ即時反映される
  await popup.evaluate(() => document.getElementById("monospaceFontEnabled").click());
  await portal.waitForFunction(() => document.documentElement.dataset.unipaMonospace === "true");
  await popup.evaluate(() => document.getElementById("monospaceFontEnabled").click());
  await portal.waitForFunction(() => !("unipaMonospace" in document.documentElement.dataset));
  await popup.close();
  await portal.close();
});

test("popup: ダーク配色 (themeMode=dark) が popup に効く / 拡張無効ならダークにしない", async (t) => {
  const saved = await storageGet("unipa.settings");
  t.after(async () => { await storageSet({ "unipa.settings": saved || {} }); });

  await storageSet({ "unipa.settings": { ...(saved || {}), themeMode: "dark" } });
  const darkPopup = await context.newPage();
  await darkPopup.goto(`chrome-extension://${extensionId}/src/popup/popup.html`);
  await darkPopup.waitForFunction(() => document.body.dataset.unipaThemeMode === "dark", null, { timeout: 10000 });
  const dark = await darkPopup.evaluate(() => ({
    mode: document.body.dataset.unipaThemeMode ?? null,
    bg: getComputedStyle(document.body).backgroundColor,
    color: getComputedStyle(document.body).color
  }));
  await darkPopup.close();
  assert.equal(dark.mode, "dark", "popup に dark モードが付いていない");
  assert.equal(dark.bg, "rgb(18, 20, 26)", "popup の背景が暗色になっていない");
  assert.equal(dark.color, "rgb(228, 226, 233)", "popup の文字色が暗色になっていない");

  // 拡張無効時はダークにしない (サイトと揃える)
  await storageSet({ "unipa.settings": { ...(saved || {}), themeMode: "dark", extensionEnabled: false } });
  const offPopup = await context.newPage();
  await offPopup.goto(`chrome-extension://${extensionId}/src/popup/popup.html`);
  await offPopup.waitForFunction(() => document.body.dataset.unipaThemeMode === "light", null, { timeout: 10000 });
  const off = await offPopup.evaluate(() => ({
    mode: document.body.dataset.unipaThemeMode ?? null,
    bg: getComputedStyle(document.body).backgroundColor
  }));
  await offPopup.close();
  assert.equal(off.mode, "light", "拡張が無効なのに popup がダークのまま");
  assert.notEqual(off.bg, "rgb(18, 20, 26)", "拡張が無効なのに popup が暗色のまま");
});

test("popup: 設定はいつでも変更でき、「設定の固定」は即時に効く", async (t) => {
  const saved = await storageGet("unipa.settings");
  t.after(async () => { await storageSet({ "unipa.settings": saved || {} }); });
  await storageSet({
    "unipa.settings": {
      ...(saved || {}),
      lockOfficialSettings: false,
      portalConsolidationEnabled: false
    }
  });
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/src/popup/popup.html`);
  await popup.waitForFunction(() => Boolean(document.body.dataset.unipaThemeMode));

  // ID 重複があると 2つめのcontrolが保存されない
  const dup = await popup.evaluate(() => {
    const ids = {};
    document.querySelectorAll("[id]").forEach((el) => { ids[el.id] = (ids[el.id] || 0) + 1; });
    return Object.entries(ids).filter(([, count]) => count > 1).map(([id]) => id);
  });
  assert.deepEqual(dup, [], "popup に ID が重複している");

  // 親OFF由来以外の入力が固まらない (変更できる)
  const disabled = await popup.evaluate(() => document.querySelectorAll('input:disabled:not([data-inactive-kind="parent"]), select:disabled:not([data-inactive-kind="parent"])').length);
  assert.equal(disabled, 0, "設定が変更できない");

  // 「設定の固定」ON → 公式の表示トグルが理由付きで固定 / OFF → すぐ解除 (再読込不要)
  await popup.evaluate(() => {
    const el = document.getElementById("lockOfficialSettings");
    el.checked = true;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await popup.waitForFunction(() => document.getElementById("showTopMenuCommon")?.disabled === true, null, { timeout: 10000 });
  const lockUi = await popup.evaluate(() => {
    const row = document.getElementById("showTopMenuCommon")?.closest("label");
    return {
      title: row?.title || "",
      reason: row?.querySelector(".setting-reason")?.textContent?.trim() || ""
    };
  });
  assert.ok(lockUi.title.includes("公式表示設定を固定") && lockUi.reason.includes("固定"), `固定理由が表示されていない: ${JSON.stringify(lockUi)}`);
  await popup.evaluate(() => {
    const el = document.getElementById("lockOfficialSettings");
    el.checked = false;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await popup.waitForFunction(() => document.getElementById("showTopMenuCommon")?.disabled === false, null, { timeout: 10000 });
  const stillLocked = await popup.evaluate(() => document.querySelectorAll('input:disabled:not([data-inactive-kind="parent"]), select:disabled:not([data-inactive-kind="parent"])').length);
  assert.equal(stillLocked, 0, "「設定の固定」をOFFにしても入力が固まったまま");

  // 統合トグルは自分でON/OFFできる
  await popup.evaluate(() => {
    const el = document.getElementById("portalConsolidationEnabled");
    el.checked = true;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await popup.waitForTimeout(300);
  assert.equal((await storageGet("unipa.settings"))?.portalConsolidationEnabled, true, "重要タブ統合をONにできない");

  await popup.evaluate(() => {
    const el = document.getElementById("portalConsolidationEnabled");
    el.checked = false;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await popup.waitForTimeout(300);
  const stored = await storageGet("unipa.settings");
  assert.equal(stored?.portalConsolidationEnabled, false, "重要タブ統合をOFFにできない");
  await popup.close();
});

test("popup: 3群タブ・基本3項目＋詳細折りたたみ（等幅フォントは下）・更新情報と全画面設定は新しいタブで開く", async (t) => {
  const popup = await context.newPage();
  t.after(async () => { await popup.close().catch(() => {}); });
  await popup.setViewportSize({ width: 420, height: 640 });
  await popup.goto(`chrome-extension://${extensionId}/src/popup/popup.html`);
  await popup.waitForFunction(() => Boolean(document.body.dataset.unipaThemeMode));

  // タブ構成: 基本 / 授業・入力 / 公式UI・管理 (420px幅でも横スクロール無し・1行揃い・初期表示は基本3項目+詳細閉じ)
  const popupLayout = await popup.evaluate(() => {
    const tabs = Array.from(document.querySelectorAll("[data-popup-tab]"));
    const rects = tabs.map((t) => t.getBoundingClientRect());
    const primaryOpenCount = document.querySelectorAll('#panel-today .is-primary-group[open] label.toggle-row, #panel-today .is-primary-group[open] label.field-row').length;
    const openDetailsCount = document.querySelectorAll('details.settings-section[data-detail-group="true"][open]').length;
    const monoInPrimary = Boolean(document.querySelector('#panel-today .is-primary-group #monospaceFontEnabled'));
    const monoSectionTitle = document.getElementById("monospaceFontEnabled")?.closest("details.settings-section")?.querySelector("summary")?.textContent?.trim() || "";
    return {
      labels: tabs.map((t) => t.textContent.trim()),
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      firstTop: Math.round(rects[0]?.top || 0),
      lastTop: Math.round(rects[rects.length - 1]?.top || 0),
      primaryOpenCount,
      openDetailsCount,
      monoInPrimary,
      monoSectionTitle
    };
  });
  assert.deepEqual(popupLayout.labels, ["基本", "授業・入力", "ポータル・管理"], "3群タブの並びが違う");
  assert.equal(popupLayout.primaryOpenCount, 3, `最初の基本設定は3項目のはず: ${popupLayout.primaryOpenCount}`);
  assert.equal(popupLayout.monoInPrimary, false, "等幅フォントが基本設定の先頭に残っている");
  assert.ok(popupLayout.monoSectionTitle.includes("外観・配色"), `等幅フォントの配置先が想定と違う: ${popupLayout.monoSectionTitle}`);
  assert.equal(popupLayout.openDetailsCount, 0, "詳細折りたたみは初期で閉じていること");
  assert.ok(popupLayout.scrollWidth <= popupLayout.clientWidth, `popupに横スクロールが発生: ${popupLayout.scrollWidth} > ${popupLayout.clientWidth}`);
  assert.ok(Math.abs(popupLayout.lastTop - popupLayout.firstTop) <= 2, `popupタブが1行に収まっていない: ${popupLayout.firstTop} vs ${popupLayout.lastTop}`);

  // ヘッダーの「更新情報」ボタンを押すと新しいタブで welcome.html?mode=update が開く
  const updateTabPromise = context.waitForEvent("page", { timeout: 10000 });
  await popup.locator("#openUpdateInfoButton").click();
  const updateTab = await updateTabPromise;
  t.after(async () => { await updateTab.close().catch(() => {}); });
  await updateTab.waitForLoadState("domcontentloaded");
  assert.ok(updateTab.url().includes("src/welcome/welcome.html?mode=update"), `更新情報が新しいタブで開かない: ${updateTab.url()}`);
  await updateTab.locator("#currentVersion").waitFor({ timeout: 10000 });

  // ポップアップを開き直して「全画面」ボタンを押すと新しいタブで popup.html?view=full が開く
  const popup2 = await context.newPage();
  t.after(async () => { await popup2.close().catch(() => {}); });
  await popup2.setViewportSize({ width: 420, height: 640 });
  await popup2.goto(`chrome-extension://${extensionId}/src/popup/popup.html`);
  await popup2.waitForSelector("#openFullSettingsButton", { timeout: 5000 });
  const fullTabPromise = context.waitForEvent("page", { timeout: 10000 });
  await popup2.locator("#openFullSettingsButton").click();
  const fullTab = await fullTabPromise;
  t.after(async () => { await fullTab.close().catch(() => {}); });
  await fullTab.waitForLoadState("domcontentloaded");
  assert.ok(fullTab.url().includes("src/popup/popup.html?view=full"), `全画面設定が新しいタブで開かない: ${fullTab.url()}`);
  await fullTab.waitForFunction(() => document.body.classList.contains("is-full-page"), null, { timeout: 5000 });
});

test("新規・既存初期値と廃止UI確認: ダッシュボードON・初回案内/3プリセット/1分ツアーは一切表示されず既存設定も維持される", async (t) => {
  const saved = await storageGet("unipa.settings");
  t.after(async () => {
    if (saved !== undefined) await storageSet({ "unipa.settings": saved });
    else await storageRemove("unipa.settings");
  });

  // 1) 新規ユーザー初期値: ダッシュボードON・拡張有効・初回案内/プリセット/ツアーUIは生成されない
  await storageRemove("unipa.settings");
  const page = await openFakePortal();
  t.after(async () => { await page.close().catch(() => {}); });
  await page.locator("#unipa-learning-dashboard").waitFor({ timeout: 15000 });

  const initial = await page.evaluate(() => ({
    active: document.documentElement.classList.contains("unipa-ext-active"),
    dashPresent: Boolean(document.getElementById("unipa-learning-dashboard")),
    hasExtBadge: Boolean(document.getElementById("unipa-dashboard-badge")),
    hasGuide: Boolean(document.getElementById("unipa-onboarding-guide")),
    hasTour: Boolean(document.getElementById("unipa-onboarding-tour")),
    pillCount: document.querySelectorAll(".unipa-onboarding-guide__pill").length
  }));
  assert.equal(initial.active, true, "新規初期値で拡張が有効になっていない");
  assert.equal(initial.dashPresent, true, "新規初期値でダッシュボードが表示されていない");
  assert.equal(initial.hasExtBadge, false, "ダッシュボードに不要なk-smappyon追加バッジが出ないこと");
  assert.equal(initial.hasGuide, false, "廃止された初回案内・移行カードが出ないこと");
  assert.equal(initial.hasTour, false, "廃止された1分ツアーUIが出ないこと");
  assert.equal(initial.pillCount, 0, "廃止された3プリセットピルが出ないこと");
  await page.close();

  // 2) 既存ユーザーの dashboard=OFF 設定は黙って上書きされない
  await storageSet({
    "unipa.settings": {
      extensionEnabled: true,
      dashboardEnabled: false,
      lockResetMigrated: true
    }
  });
  const keepPage = await openFakePortal();
  t.after(async () => { await keepPage.close().catch(() => {}); });
  await keepPage.waitForTimeout(600);
  const keepState = await keepPage.evaluate(() => ({
    dashPresent: Boolean(document.getElementById("unipa-learning-dashboard")),
    hasGuide: Boolean(document.getElementById("unipa-onboarding-guide")),
    hasTour: Boolean(document.getElementById("unipa-onboarding-tour"))
  }));
  assert.equal(keepState.dashPresent, false, "既存ユーザーのdashboard=OFF設定が維持されること");
  assert.equal(keepState.hasGuide, false, "既存ユーザーでも移行カードが出ないこと");
  assert.equal(keepState.hasTour, false, "既存ユーザーでも1分ツアーが出ないこと");
  await keepPage.close();

  // 3) welcome.html はセットアップ・3プリセット・ツアーを持たず更新履歴画面を表示する
  const welcomePage = await context.newPage();
  t.after(async () => { await welcomePage.close().catch(() => {}); });
  await welcomePage.goto(`chrome-extension://${extensionId}/src/welcome/welcome.html`);
  await welcomePage.locator("#updateContent:not([hidden])").waitFor({ timeout: 10000 });
  assert.equal(await welcomePage.locator("#setupContent, #presetCardList, #setupOpenPortalTourButton").count(), 0);
  await welcomePage.close();
});

test("popup: 外観・配色と背景画像の分離・折りたたみ連動・表示トグル向き整理", async (t) => {
  const saved = await storageGet("unipa.settings");
  t.after(async () => { await storageSet({ "unipa.settings": saved || {} }); });
  await storageSet({
    "unipa.settings": {
      extensionEnabled: true,
      portalCleanupEnabled: false,
      hideMonthScheduleTabEnabled: false,
      hideHeaderPersonalInfo: false,
      hideFooterEnabled: false,
      customThemeEnabled: false,
      customBgEnabled: false
    }
  });

  const popup = await context.newPage();
  t.after(async () => { await popup.close().catch(() => {}); });
  await popup.goto(`chrome-extension://${extensionId}/src/popup/popup.html`);
  await popup.waitForFunction(() => Boolean(document.body.dataset.unipaThemeMode));

  assert.equal(await popup.locator("#quickPresetCard").count(), 0, "案A採用によりポップアップからプリセット欄が削除されていること");
  assert.equal(await popup.locator("#resetDefaultSettingsButton").count(), 0, "標準設定に戻すボタンが削除されていること");
  assert.equal(await popup.locator("#smartModeEnabled").count(), 0, "ポータル整理モード(#smartModeEnabled)が削除されていること");

  // 1) 外観・配色と背景画像が2セクションに分離され、親OFF時は子グループが折りたたまれていること
  const splitCheck = await popup.evaluate(() => {
    const sections = Array.from(document.querySelectorAll("#panel-today details.settings-section"));
    const appearanceSec = sections.find((s) => (s.querySelector("summary")?.textContent || "").includes("外観・配色"));
    const bgSec = sections.find((s) => (s.querySelector("summary")?.textContent || "").includes("背景画像"));
    return {
      foundAppearance: Boolean(appearanceSec),
      hasThemeMode: Boolean(appearanceSec?.querySelector("#themeMode")),
      hasCourseColor: Boolean(appearanceSec?.querySelector("#courseColorCodingEnabled")),
      hasCustomTheme: Boolean(appearanceSec?.querySelector("#customThemeEnabled")),
      hasMono: Boolean(appearanceSec?.querySelector("#monospaceFontEnabled")),
      foundBg: Boolean(bgSec),
      hasCustomBg: Boolean(bgSec?.querySelector("#customBgEnabled")),
      hasAutoTheme: Boolean(bgSec?.querySelector("#customBgAutoThemeEnabled")),
      themeGroupCollapsed: Boolean(document.getElementById("group-custom-theme")?.classList.contains("is-collapsed")),
      bgGroupCollapsed: Boolean(document.getElementById("group-custom-bg")?.classList.contains("is-collapsed"))
    };
  });
  assert.deepEqual(splitCheck, {
    foundAppearance: true,
    hasThemeMode: true,
    hasCourseColor: true,
    hasCustomTheme: true,
    hasMono: true,
    foundBg: true,
    hasCustomBg: true,
    hasAutoTheme: true,
    themeGroupCollapsed: true,
    bgGroupCollapsed: true
  }, "外観・配色と背景画像が分離され、初期OFF時は折りたたみされていること");

  // カスタムカラー・背景画像をONにすると各子グループが展開されること
  await popup.evaluate(() => {
    const ct = document.getElementById("customThemeEnabled");
    ct.checked = true;
    ct.dispatchEvent(new Event("change", { bubbles: true }));
    const cb = document.getElementById("customBgEnabled");
    cb.checked = true;
    cb.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await popup.waitForFunction(() => (
    !document.getElementById("group-custom-theme")?.classList.contains("is-collapsed") &&
    !document.getElementById("group-custom-bg")?.classList.contains("is-collapsed")
  ), null, { timeout: 5000 });

  // 2) バニラ公式要素はすべて既定OFF(ON=非表示)、拡張追加5項目は既定ON(ON=表示)
  const toggleOrientation = await popup.evaluate(() => {
    const vanillaInvertIds = [
      "showImportantTab", "showLegacyDeadlinePanel", "showMyScheduleAdd", "showLessonMemo",
      "showTopMenuContainer", "showTopMenuCommon", "showTopMenuAcademic",
      "showTopMenuRegistration", "showTopMenuAttendance", "showTopMenuCareer",
      "showHeaderActionButtons",
      "showAssignmentButton", "showMaterialsButton", "showSyllabusButton", "showClassProfileButton",
      "showTestButton", "showQuestionnaireButton", "showLearningStatusButton", "showQuestionAnswerButton",
      "showProjectButton", "showCourseLearningButton", "showCourseEvaluationAnswerButton",
      "showCourseEvaluationResultsButton", "showClickerButton"
    ];
    const vanillaDirectIds = ["hideMonthScheduleTabEnabled", "portalCleanupEnabled", "hideFooterEnabled", "hideHeaderPersonalInfo"];
    const extAddedIds = ["showLessonBulletinTab", "showTestsTab", "showSubmittedTab", "showHiddenTab", "showPortalShortcutTabs"];
    const inspect = (ids) => ids.map((id) => {
      const input = document.getElementById(id);
      return { id, checked: Boolean(input?.checked), invertAttr: input?.dataset?.invert || "" };
    });
    return {
      vanillaInvert: inspect(vanillaInvertIds),
      vanillaDirect: inspect(vanillaDirectIds),
      extAdded: inspect(extAddedIds)
    };
  });
  for (const item of toggleOrientation.vanillaInvert) {
    assert.equal(item.invertAttr, "true", `${item.id} に data-invert="true" が付いていること`);
    assert.equal(item.checked, false, `${item.id} が初期状態(表示)でOFF(checked=false)になっていること`);
  }
  for (const item of toggleOrientation.vanillaDirect) {
    assert.equal(item.invertAttr, "", `${item.id} に data-invert が付いていないこと`);
    assert.equal(item.checked, false, `${item.id} が初期状態(表示)でOFF(checked=false)になっていること`);
  }
  for (const item of toggleOrientation.extAdded) {
    assert.equal(item.invertAttr, "", `${item.id} に data-invert が付いていないこと`);
    assert.equal(item.checked, true, `${item.id} が初期状態(表示)でON(checked=true)になっていること`);
  }

  // 3) バニラ非表示トグルをONにすると該当要素が非表示設定で保存され、#showTopMenuContainer ON で #group-top-menu が無効化される
  await popup.locator("#tab-behavior").click();
  await popup.evaluate(() => {
    window.__noReload = true;
    for (const id of ["portalCleanupEnabled", "hideHeaderPersonalInfo", "showImportantTab", "showTopMenuContainer"]) {
      const el = document.getElementById(id);
      el.checked = true;
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }
  });
  await popup.waitForTimeout(300);
  const afterToggle = await storageGet("unipa.settings");
  assert.equal(afterToggle?.portalCleanupEnabled, true, "「左側のサブポータルを隠す」ONで portalCleanupEnabled=true で保存されること");
  assert.equal(afterToggle?.hideHeaderPersonalInfo, true, "「学籍番号・氏名を隠す」ONで hideHeaderPersonalInfo=true で保存されること");
  assert.equal(afterToggle?.showImportantTab, false, "「重要タブを隠す」ONで showImportantTab=false で保存されること");
  assert.equal(afterToggle?.showTopMenuContainer, false, "「上部メニュー全体を隠す」ONで showTopMenuContainer=false で保存されること");
  assert.equal(await popup.locator("#showTopMenuCommon").isDisabled(), true, "上部メニュー全体を隠すON時に項目が無効化されること");
  const survived = await popup.evaluate(() => Boolean(window.__noReload));
  assert.equal(survived, true, "設定切替で popup が不要に再読込されないこと");
  await popup.close();

  // 4) 初回導入モード welcome.html?mode=install が簡潔な案内を表示し、UPDATE_NOTICE_KEY を上書きしない
  const savedNotice = await storageGet("ksmappyon.update.notice");
  await storageRemove("ksmappyon.update.notice");
  t.after(async () => {
    if (savedNotice !== undefined) await storageSet({ "ksmappyon.update.notice": savedNotice });
    else await storageRemove("ksmappyon.update.notice");
  });
  const installPage = await context.newPage();
  t.after(async () => { await installPage.close().catch(() => {}); });
  await installPage.goto(`chrome-extension://${extensionId}/src/welcome/welcome.html?mode=install`);
  await installPage.waitForSelector("#openKsmapyButton:not([hidden])", { timeout: 10000 });
  const installInfo = await installPage.evaluate(() => ({
    eyebrow: document.getElementById("welcomeEyebrow")?.textContent || "",
    heading: document.getElementById("updateHeading")?.textContent || "",
    versionHidden: Boolean(document.querySelector(".version-line")?.hidden),
    featureCount: document.querySelectorAll("#releaseFeatures li").length,
    fixesHidden: Boolean(document.getElementById("releaseFixes")?.hidden)
  }));
  assert.equal(installInfo.eyebrow, "インストール完了");
  assert.equal(installInfo.heading, "はじめに");
  assert.equal(installInfo.versionHidden, true);
  assert.equal(installInfo.featureCount, 4);
  assert.equal(installInfo.fixesHidden, true);
  assert.equal(await storageGet("ksmappyon.update.notice"), undefined, "installモードは update.notice を事前書込しないこと");
  await installPage.close();
});

test("ダッシュボード安定化・a11y: キーボード操作(tablist)・同名別科目アンケート表示・課題再検索遷移", async (t) => {
  const savedSettings = await storageGet("unipa.settings");
  const savedQuestionnaires = await storageGet("unipa.questionnaire.entries");
  const savedDeadlines = await storageGet("unipa.deadline.entries");
  const savedCourseMap = await storageGet("unipa.questionnaire.course-map");
  t.after(async () => {
    await storageSet({ "unipa.settings": savedSettings || {} });
    if (savedQuestionnaires) await storageSet({ "unipa.questionnaire.entries": savedQuestionnaires });
    else await storageRemove("unipa.questionnaire.entries");
    if (savedDeadlines) await storageSet({ "unipa.deadline.entries": savedDeadlines });
    else await storageRemove("unipa.deadline.entries");
    if (savedCourseMap) await storageSet({ "unipa.questionnaire.course-map": savedCourseMap });
    else await storageRemove("unipa.questionnaire.course-map");
  });

  await storageSet({
    "unipa.settings": {
      ...(savedSettings || {}),
      modernUiEnabled: true,
      themeMode: "dark",
      dashboardEnabled: true,
      dashboardCollapsed: false,
      dashboardShowTasks: true,
      dashboardShowQuestionnaires: true
    },
    "unipa.questionnaire.entries": {
      entries: [
        {
          id: "q-course-a",
          type: "アンケート",
          title: "リアクションペーパー",
          lessonName: "法と社会参加",
          date: "2099/10/25(日) 23:59",
          status: "unanswered",
          statusText: "未回答"
        },
        {
          id: "q-course-b",
          type: "アンケート",
          title: "リアクションペーパー",
          lessonName: "英米地域文化論II",
          date: "2099/10/25(日) 23:59",
          status: "in_progress",
          statusText: "回答中"
        }
      ],
      fetchedAt: new Date().toISOString()
    },
    "unipa.deadline.entries": {
      entries: [
        {
          id: "task-rebind",
          type: "課題",
          title: "期末エッセイ下書き",
          lessonName: "芸術学概論",
          date: "2099/10/29(木) 23:59",
          status: "unsubmitted",
          sourceRoute: "portal"
        },
        {
          id: "task-remote-only",
          type: "課題",
          title: "別画面の未接続課題",
          lessonName: "比較政治入門",
          date: "2099/10/30(金) 23:59",
          status: "unsubmitted",
          source: "profile",
          sourceRoute: "profile"
        }
      ],
      fetchedAt: new Date().toISOString()
    }
  });

  const page = await context.newPage();
  await page.route("https://ksmapy.kokugakuin.ac.jp/__e2e__/portal-dash**", (route) => {
    const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>K-SMAPY portal</title></head><body>
      <div id="portalDate"><p><span class="dateDisp">2026/10/22(木)</span></p></div>
      <div id="portalLessonList">
        <div class="lessonMain">
          <div class="lessonTitle">芸術学概論</div>
          <div class="lessonKeijiArea"><ul><li class="ui-datalist-item">
            <span class="signPortal">課題</span>
            <a href="#matched-task" id="e2e-matched-task-link" class="textTitle" onclick="window.__clickedTask = true; return false;">期末エッセイ下書き</a>
            <span class="textDate">2099/10/29(木) 23:59</span>
          </li></ul></div>
        </div>
      </div>
      <div id="portalSupport"><div class="portalCont"><h2>クラスプロファイル</h2><a href="#profile" onclick="window.__clickedProfile = true; return false;">クラスプロファイル</a></div></div>
      <div id="mainWrapBottomPortal"></div>
    </body></html>`;
    return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html });
  });

  await page.goto("https://ksmapy.kokugakuin.ac.jp/__e2e__/portal-dash");
  await page.waitForSelector('#unipa-learning-dashboard [role="tablist"]', { timeout: 10000 });

  const dashLayout = await page.evaluate(() => {
    const dash = document.getElementById("unipa-learning-dashboard");
    const section = dash?.querySelector(".unipa-dashboard-section");
    const summary = dash?.querySelector(".unipa-accordion-summary");
    const actions = Array.from(dash?.querySelectorAll(".unipa-dashboard__actions .unipa-button") || []).map((b) => b.textContent.trim());
    return {
      dashBorder: dash ? getComputedStyle(dash).borderTopWidth : "",
      secBorder: section ? getComputedStyle(section).borderTopWidth : "",
      summaryBorder: summary ? getComputedStyle(summary).borderTopWidth : "",
      actions
    };
  });
  assert.equal(dashLayout.dashBorder, "1px", "ダッシュボード外枠が1pxであること");
  assert.equal(dashLayout.secBorder, "1px", "課題・アンケートパネル四辺が1px枠で囲まれること");
  assert.equal(dashLayout.summaryBorder, "0px", "アコーディオン見出しに余計な上枠線が付かないこと");
  assert.deepEqual(dashLayout.actions, ["課題検索"], `ダッシュボード右上のボタンは課題検索のみであること: ${JSON.stringify(dashLayout.actions)}`);

  const overviewTab = page.locator('#unipa-learning-dashboard [role="tab"][data-unipa-tab="overview"]');
  await overviewTab.focus();
  await page.keyboard.press("ArrowRight");
  const tasksActive = await page.locator('#unipa-learning-dashboard [role="tab"][data-unipa-tab="tasks"]').getAttribute("aria-selected");
  assert.equal(tasksActive, "true", "ArrowRight キーで課題タブが選択されること");
  await page.keyboard.press("End");
  const lastTabSelected = await page.locator('#unipa-learning-dashboard [role="tab"]').last().getAttribute("aria-selected");
  assert.equal(lastTabSelected, "true", "End キーで末尾タブに移動できること");

  // アンケートタブで同名別科目が2件とも科目名付きで表示されること
  await page.locator('#unipa-learning-dashboard [role="tab"][data-unipa-tab="questionnaires"]').click();
  const qCards = page.locator("#unipa-learning-dashboard .unipa-row-card");
  await qCards.first().waitFor({ timeout: 5000 });
  const qCount = await qCards.count();
  assert.equal(qCount, 2, "同名別科目のアンケート2件がすべて表示されること");
  const qText = await page.locator("#unipa-learning-dashboard .unipa-dashboard__content").innerText();
  assert.ok(qText.includes("法と社会参加") && qText.includes("英米地域文化論II"), "各アンケートカードに科目名が表示されること");

  // 課題タブ: DOM再描画で旧sourceElementが切り離されても再検索で公式リンクを起動できること & 存在しない課題クリック時に存在しないassignmentメニューエラーを出さないこと
  await page.locator('#unipa-learning-dashboard [role="tab"][data-unipa-tab="tasks"]').click();
  await page.evaluate(() => {
    const oldLink = document.getElementById("e2e-matched-task-link");
    const cloned = oldLink?.cloneNode(true);
    if (cloned) {
      cloned.setAttribute("onclick", "window.__clickedTask = true; return false;");
      oldLink.replaceWith(cloned);
    }
  });
  await page.locator('#unipa-learning-dashboard .unipa-task-card', { hasText: "期末エッセイ下書き" }).click();
  const clickedMatched = await page.evaluate(() => Boolean(window.__clickedTask));
  assert.equal(clickedMatched, true, "sourceElement未接続でもDOM再検索で公式課題リンクを起動できること");

  await page.locator('#unipa-learning-dashboard .unipa-task-card', { hasText: "別画面の未接続課題" }).click();
  await page.waitForTimeout(200);
  const liveMsg = await page.locator('#unipa-learning-dashboard [aria-live]').innerText();
  assert.ok(!/課題一覧|メニューにない/.test(liveMsg), "存在しないassignmentルート探索のエラーを出さず案内またはプロファイル遷移すること");

  await storageSet({
    "unipa.settings": {
      ...(savedSettings || {}),
      modernUiEnabled: true,
      themeMode: "dark",
      dashboardEnabled: true,
      dashboardShowTasks: true,
      dashboardShowQuestionnaires: true
    }
  });
  await page.reload();
  await page.waitForSelector("#unipa-learning-dashboard .unipa-dashboard__actions", { timeout: 10000 });
  const hiddenActions = await page.evaluate(() =>
    Array.from(document.querySelectorAll("#unipa-learning-dashboard .unipa-dashboard__actions .unipa-button")).map((b) => b.textContent.trim())
  );
  assert.ok(!["出欠", "時間割", "成績", "折りたたむ", "展開"].some((l) => hiddenActions.includes(l)), `不要ボタンが残っている: ${JSON.stringify(hiddenActions)}`);
  assert.deepEqual(hiddenActions, ["課題検索"], "ダッシュボード右上のボタンは課題検索のみであること");
  await page.close();
});

test("ダークモード M3 色統一: タブ・フィルタ・バッジ・ボタン・カードで白抜けしない", async (t) => {
  const savedSettings = await storageGet("unipa.settings");
  t.after(async () => { await storageSet({ "unipa.settings": savedSettings || {} }); });

  await storageSet({
    "unipa.settings": {
      ...(savedSettings || {}),
      modernUiEnabled: true,
      themeMode: "dark",
      dashboardEnabled: true,
      dashboardCollapsed: false,
      dashboardShowQuestionnaires: true
    }
  });

  const page = await openFakePortal();
  await page.waitForSelector('#unipa-learning-dashboard [role="tab"]', { timeout: 10000 });
  await page.locator('#unipa-learning-dashboard [role="tab"][data-unipa-tab="questionnaires"]').click();
  await page.waitForSelector("#unipa-learning-dashboard .unipa-filter-button", { timeout: 5000 });

  const styles = await page.evaluate(() => {
    const read = (selector) => {
      const el = document.querySelector(selector);
      if (!el) return null;
      const cs = getComputedStyle(el);
      return { bg: cs.backgroundColor, color: cs.color, border: cs.borderColor };
    };
    return {
      header: read("#unipa-learning-dashboard .unipa-dashboard__header"),
      activeTab: read("#unipa-learning-dashboard .unipa-tab.is-active"),
      inactiveTab: read("#unipa-learning-dashboard .unipa-tab:not(.is-active)"),
      activeFilter: read("#unipa-learning-dashboard .unipa-filter-button.is-active"),
      inactiveFilter: read("#unipa-learning-dashboard .unipa-filter-button:not(.is-active)"),
      neutralBadge: read("#unipa-learning-dashboard .unipa-badge.is-neutral, #unipa-learning-dashboard .unipa-status.is-neutral")
    };
  });

  const brightBgs = ["rgb(255, 255, 255)", "rgb(255, 254, 249)", "rgb(234, 234, 234)", "rgb(238, 238, 238)", "rgb(240, 240, 240)", "rgb(249, 249, 249)"];
  Object.entries(styles).forEach(([name, entry]) => {
    if (!entry) return;
    assert.ok(!brightBgs.includes(entry.bg), `${name} の背景色が白抜けしている: ${entry.bg}`);
    assert.notEqual(entry.color, "rgb(34, 34, 34)", `${name} の文字色が暗いままになっている: ${entry.color}`);
    assert.notEqual(entry.color, "rgb(225, 112, 9)", `${name} にレガシーオレンジ文字が直書き残存している`);
  });
  await page.close();
});

test("実測ポータルレイアウト再現: アイコン黒灰混在解消・DADSフォーカス・フッター・日付ボタン・DR優先", async (t) => {
  const savedSettings = await storageGet("unipa.settings");
  t.after(async () => { await storageSet({ "unipa.settings": savedSettings || {} }); });

  await storageSet({
    "unipa.settings": {
      ...(savedSettings || {}),
      modernUiEnabled: true,
      themeMode: "dark"
    }
  });

  const page = await openFakePortal({ url: FAKE_REAL_LAYOUT_URL });
  t.after(async () => { await page.close().catch(() => {}); });
  await page.waitForSelector("#unipa-ksmappyon-settings-button img", { timeout: 10000 });

  // タブ操作で DADS 2重フォーカスリング (:focus-visible) を実際の発火で確認する
  await page.focus("#e2e-real-header-focus-anchor");
  await page.keyboard.press("Tab");
  const focusStyle = await page.evaluate(() => {
    const active = document.activeElement;
    const cs = active ? getComputedStyle(active) : null;
    return {
      hasFocusVisible: Boolean(active && active.matches(":focus-visible")),
      outlineColor: cs?.outlineColor,
      outlineWidth: cs?.outlineWidth,
      boxShadow: cs?.boxShadow
    };
  });
  assert.equal(focusStyle.hasFocusVisible, true, "Tab操作で :focus-visible が発火していない");
  assert.equal(focusStyle.outlineColor, "rgb(255, 212, 61)", "DADS ダークフォーカスリング色が適用されていない");
  assert.equal(focusStyle.outlineWidth, "4px", "DADS フォーカスリング太さ (4px) が適用されていない");
  assert.notEqual(focusStyle.boxShadow, "none", "DADS 2重フォーカスリングの内側ギャップが適用されていない");

  // 実ページ再現DOMの computedStyle 検証
  const metrics = await page.evaluate(() => {
    const cs = (sel, pseudo) => {
      const el = document.querySelector(sel);
      return el ? getComputedStyle(el, pseudo || undefined) : null;
    };
    const rect = (sel) => document.querySelector(sel)?.getBoundingClientRect() || null;

    // 未差し替え upLogo の場合のブレンド確認
    const unreplacedLogo = document.createElement("img");
    unreplacedLogo.src = "https://ksmapy.kokugakuin.ac.jp/__e2e__/upLogo.png";
    document.querySelector("#headerForm header").appendChild(unreplacedLogo);
    const unreplacedCs = getComputedStyle(unreplacedLogo);

    const pyonImg = document.querySelector("#unipa-ksmappyon-settings-button img");
    const lastweekBtn = document.querySelector("#e2e-real-lastweek");
    const lastweekText = document.querySelector("#e2e-real-lastweek .ui-button-text");
    const calBtn = document.querySelector("#e2e-real-cal-trigger");
    const calText = document.querySelector("#e2e-real-cal-trigger .ui-button-text");
    const iconKeiji = cs("#e2e-real-icon-keiji");
    const iconKeijiBefore = cs("#e2e-real-icon-keiji", "::before");
    const iconTimetable = cs("#e2e-real-icon-timetable");
    const iconTimetableBefore = cs("#e2e-real-icon-timetable", "::before");
    const iconCp = cs("#e2e-real-icon-cp");
    const iconCpBefore = cs("#e2e-real-icon-cp", "::before");

    return {
      loginTextColor: cs("#e2e-real-login-text")?.color,
      headerBtnWidth: cs("#e2e-real-header-setting")?.width,
      headerBtnHoverFaceBg: cs("#e2e-real-header-setting span:nth-child(1)")?.backgroundColor,
      headerBtnNormalFaceBg: cs("#e2e-real-header-setting span:nth-child(2)")?.backgroundColor,
      headerBtnNormalFaceBorder: cs("#e2e-real-header-setting span:nth-child(2)")?.borderTopColor,
      pyonAlt: pyonImg?.getAttribute("alt"),
      pyonWidth: pyonImg?.getAttribute("width"),
      pyonHeight: pyonImg?.getAttribute("height"),
      unreplacedMixBlend: unreplacedCs.mixBlendMode,
      subDetailBg: cs("#e2e-real-subdetail")?.backgroundColor,
      infoBtnKeijiBg: cs("#e2e-real-infobtn-keiji")?.backgroundColor,
      infoBtnTimetableBg: cs("#e2e-real-infobtn-timetable")?.backgroundColor,
      newNumberBg: cs("#e2e-real-newnumber")?.backgroundColor,
      newNumberColor: cs("#e2e-real-newnumber")?.color,
      icons: [
        { name: "keiji", filter: iconKeiji?.filter, bg: iconKeiji?.backgroundColor, radius: iconKeiji?.borderRadius, beforeBg: iconKeijiBefore?.backgroundColor, mask: iconKeijiBefore?.maskImage || iconKeijiBefore?.webkitMaskImage },
        { name: "timetable", filter: iconTimetable?.filter, bg: iconTimetable?.backgroundColor, radius: iconTimetable?.borderRadius, beforeBg: iconTimetableBefore?.backgroundColor, mask: iconTimetableBefore?.maskImage || iconTimetableBefore?.webkitMaskImage },
        { name: "cp", filter: iconCp?.filter, bg: iconCp?.backgroundColor, radius: iconCp?.borderRadius, beforeBg: iconCpBefore?.backgroundColor, mask: iconCpBefore?.maskImage || iconCpBefore?.webkitMaskImage }
      ],
      lastweekRadius: lastweekBtn ? getComputedStyle(lastweekBtn).borderRadius : null,
      lastweekShadow: lastweekBtn ? getComputedStyle(lastweekBtn).boxShadow : null,
      lastweekTextDisplay: lastweekText ? getComputedStyle(lastweekText).display : null,
      lastweekBeforeTop: lastweekText ? getComputedStyle(lastweekText, "::before").top : null,
      lastweekBeforeColor: lastweekText ? getComputedStyle(lastweekText, "::before").color : null,
      dispNoneDisplay: cs("#e2e-real-dispnone")?.display,
      dateDispBg: cs("#e2e-real-datedisp")?.backgroundColor,
      dateDispOverlap: (() => {
        const d = rect("#e2e-real-datedisp");
        const b = lastweekBtn?.getBoundingClientRect();
        return Boolean(d && b && d.right > b.left && d.bottom > b.top && d.top < b.bottom);
      })(),
      calWidth: calBtn?.getBoundingClientRect().width,
      calHeight: calBtn?.getBoundingClientRect().height,
      calTextWidth: calText?.getBoundingClientRect().width,
      myscheduleBg: cs("#e2e-real-myschedule")?.backgroundColor,
      ourscheduleBg: cs("#e2e-real-ourschedule")?.backgroundColor,
      lessonBg: cs("#e2e-real-lesson-plain")?.backgroundColor,
      supportActiveTabBg: cs("#e2e-real-support-active-tab")?.backgroundColor,
      footerBg: cs("#e2e-real-footer")?.backgroundColor,
      footerColor: cs("#e2e-real-footer")?.color
    };
  });

  // ヘッダー統一検証
  assert.equal(metrics.loginTextColor, "rgb(228, 226, 233)", "header .loginInfo が黒文字から暗色用文字色へ上書きされていない");
  assert.equal(metrics.headerBtnWidth, "58px", ".headerBtn 幅が 58px に統一されていない");
  assert.equal(metrics.headerBtnNormalFaceBg, "rgb(32, 36, 45)", ".headerBtn 通常面の背景が統一カード色に揃っていない");
  assert.equal(metrics.headerBtnHoverFaceBg, "rgb(29, 57, 92)", ".headerBtn ホバー面がプライマリソフト色に揃っていない");
  assert.equal(metrics.headerBtnNormalFaceBorder, "rgb(52, 57, 70)", ".headerBtn 通常面の枠線が統一されていない");
  assert.equal(metrics.pyonAlt, "", "DADS準拠: pyon ボタンのテキストラベル併用アイコンは alt=\"\" にすべき");
  assert.equal(metrics.pyonWidth, "20");
  assert.equal(metrics.pyonHeight, "20");
  assert.equal(metrics.unreplacedMixBlend, "screen", "未差し替え upLogo の黒帯を馴染ませる screen ブレンドが欠如");

  // アイコン周囲の黒・灰・白ベタ混在解消検証
  assert.equal(metrics.subDetailBg, "rgb(24, 27, 34)", ".portalSubDetail が公式 #f5f5f5 !important に負けている");
  assert.equal(metrics.infoBtnKeijiBg, "rgba(0, 0, 0, 0)", ".infoBtn が黒 .ui-widget-content 枠のまま浮いている");
  assert.equal(metrics.infoBtnTimetableBg, "rgba(0, 0, 0, 0)", ".infoBtn (時間割) の背景が透過調和していない");
  assert.equal(metrics.newNumberBg, "rgb(255, 180, 171)", ".newNumber の背景色がトークン化されていない");
  assert.equal(metrics.newNumberColor, "rgb(65, 14, 11)", ".newNumber の文字色コントラストが不足");
  for (const icon of metrics.icons) {
    assert.equal(icon.filter, "none", `${icon.name} アイコンに白ベタ反用の invert が残っている`);
    assert.equal(icon.bg, "rgb(29, 57, 92)", `${icon.name} アイコンコンテナ背景が --unipa-primary-soft で統一されていない`);
    assert.equal(icon.radius, "0px", `${icon.name} アイコンにモダン角丸が付かないこと`);
    assert.equal(icon.beforeBg, "rgb(214, 227, 255)", `${icon.name} SVGマスク前景色が --unipa-on-primary-soft になっていない`);
    assert.ok(String(icon.mask || "").includes("data:image/svg+xml"), `${icon.name} アイコンの統一 SVG mask-image が未設定: ${icon.mask}`);
  }

  // 日付ナビ・カレンダーボタン文字重なり解消検証
  assert.notEqual(metrics.lastweekRadius, "999px", "モダン角丸(999px)が付かないこと");
  assert.equal(metrics.lastweekShadow, "none", "非フォーカス時の通常状態ではフラット(shadowなし)を維持すべき");
  assert.ok(["flex", "inline-flex"].includes(metrics.lastweekTextDisplay), `lastweek span の display が不正: ${metrics.lastweekTextDisplay}`);
  assert.equal(metrics.lastweekBeforeTop, "0px");
  assert.equal(metrics.lastweekBeforeColor, "rgb(228, 226, 233)", "公式 #mainWrapBottomPortal .ui-button span::before の暗色上書きが負けて矢印アイコンが暗くなっている");
  assert.equal(metrics.dispNoneDisplay, "none", ".dateBtnArea 内の .dispNone 隠しボタンが誤って露出している");
  assert.equal(metrics.dateDispBg, "rgba(0, 0, 0, 0)", "#portalDate .dateDisp の背景色が透過になっていない");
  assert.equal(metrics.dateDispOverlap, false, "#portalDate .dateDisp と .dateBtnArea が重なっている");
  assert.ok(metrics.calWidth >= 34, `カレンダートリガー幅不足: ${metrics.calWidth}`);
  assert.ok(metrics.calHeight >= 32, `カレンダートリガー高さ不足: ${metrics.calHeight}`);
  assert.ok(metrics.calTextWidth <= 1, `カレンダーボタン内部文字が重なり幅を持っている: ${metrics.calTextWidth}`);

  // スケジュール・タブ・フッター詳細度克服検証
  assert.equal(metrics.myscheduleBg, "rgb(32, 36, 45)", ".myscheduleArea が公式水色 !important に負けている");
  assert.equal(metrics.ourscheduleBg, "rgb(32, 36, 45)", ".ourscheduleArea が公式明灰 !important に負けている");
  assert.equal(metrics.lessonBg, "rgb(32, 36, 45)", ".lessonArea の背景が統一されていない");
  assert.equal(metrics.supportActiveTabBg, "rgb(29, 57, 92)", "#portalSupport 選択タブの背景が統一されていない");
  assert.equal(metrics.footerBg, "rgb(24, 27, 34)", "footer の白帯が残存している");
  assert.equal(metrics.footerColor, "rgb(194, 200, 214)", "footer の文字色が統一されていない");

  // Dark Reader 検出時は自前ダーク（SVG マスク・footer 上書き等）を解除して DR に譲る
  await page.evaluate(() => {
    const s = document.createElement("style");
    s.className = "darkreader";
    s.textContent = "html:not(#darkreader) body { background: #202020; }";
    document.head.appendChild(s);
  });
  await page.waitForFunction(() => document.documentElement.dataset.unipaDarkreader === "true", null, { timeout: 5000 });
  const drState = await page.evaluate(() => ({
    drFlag: document.documentElement.dataset.unipaDarkreader,
    iconBeforeContent: getComputedStyle(document.querySelector("#e2e-real-icon-keiji"), "::before").content,
    footerBg: getComputedStyle(document.querySelector("#e2e-real-footer")).backgroundColor
  }));
  assert.equal(drState.drFlag, "true");
  assert.equal(drState.iconBeforeContent, "none", "DR有効時に自前アイコンSVGマスクが残っている");
  assert.notEqual(drState.footerBg, "rgb(24, 27, 34)", "DR有効時に自前footerダーク色が残っている");

  await page.close();
});

test("公式UI・ダッシュボード連携: 提出済み/回答済み色変更・各掲示左ゴミ箱非表示＆非表示タブ復元・日付右バッジ", async (t) => {
  const savedSettings = await storageGet("unipa.settings");
  const savedSubmitted = await storageGet("submittedCache");
  const savedHidden = await storageGet("unipa.hidden.portal-items");
  const savedDeadlines = await storageGet("unipa.deadline.entries");
  const savedQuestionnaires = await storageGet("unipa.questionnaire.entries");

  t.after(async () => {
    await storageSet({ "unipa.settings": savedSettings || {} });
    if (savedSubmitted) await storageSet({ submittedCache: savedSubmitted });
    else await storageRemove("submittedCache");
    if (savedHidden) await storageSet({ "unipa.hidden.portal-items": savedHidden });
    else await storageRemove("unipa.hidden.portal-items");
    if (savedDeadlines) await storageSet({ "unipa.deadline.entries": savedDeadlines });
    else await storageRemove("unipa.deadline.entries");
    if (savedQuestionnaires) await storageSet({ "unipa.questionnaire.entries": savedQuestionnaires });
    else await storageRemove("unipa.questionnaire.entries");
  });

  await storageSet({
    "unipa.settings": {
      ...(savedSettings || {}),
      modernUiEnabled: true,
      themeMode: "light",
      dashboardEnabled: true,
      dashboardCollapsed: false,
      dashboardShowTasks: true,
      dashboardShowQuestionnaires: true,
      dashboardShowSubmitted: true,
      portalConsolidationEnabled: false
    },
    "unipa.hidden.portal-items": {},
    submittedCache: {
      "done-task-1": {
        id: "done-task-1",
        type: "課題",
        title: "演習課題A",
        lessonName: "データ科学入門",
        date: "2099/11/10(火) 23:59",
        status: "submitted",
        submittedAt: new Date().toISOString()
      }
    },
    "unipa.deadline.entries": {
      entries: [
        {
          id: "open-task-1",
          type: "課題",
          title: "未提出レポートA",
          lessonName: "法学基礎",
          date: "2099/11/15(日) 23:59",
          status: "unsubmitted",
          sourceRoute: "portal"
        }
      ],
      fetchedAt: new Date().toISOString()
    },
    "unipa.questionnaire.entries": {
      entries: [
        {
          id: "open-q-1",
          type: "アンケート",
          title: "中間授業アンケート",
          lessonName: "法学基礎",
          date: "2099/11/12(木) 23:59",
          status: "unanswered",
          statusText: "未回答"
        },
        {
          id: "done-q-1",
          type: "アンケート",
          title: "初回確認アンケート",
          lessonName: "データ科学入門",
          date: "2099/11/01(日) 23:59",
          status: "answered",
          statusText: "回答済"
        }
      ],
      fetchedAt: new Date().toISOString()
    }
  });

  const page = await context.newPage();
  t.after(async () => { await page.close().catch(() => {}); });
  await page.route("https://ksmapy.kokugakuin.ac.jp/__e2e__/portal-newfeat**", (route) => {
    const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>K-SMAPY portal</title>
      <style>
        #portalDate { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
        #portalDate .dateDisp { font-size: 20px; }
        .ui-tabs-panel ul { list-style: none; padding: 0; margin: 0; }
        .ui-tabs-panel li { padding: 4px 8px; }
      </style>
    </head><body>
      <div id="portalDate">
        <p><span id="e2e-nf-datedisp" class="dateDisp">2026/10/07(水)</span></p>
        <p id="e2e-nf-datebtnarea" class="dateBtnArea"><button type="button" class="ui-button"><span class="ui-button-text">前週</span></button></p>
      </div>
      <div id="portalSupport">
        <div class="ui-tabs ui-widget">
          <ul class="ui-tabs-nav ui-helper-reset ui-helper-clearfix ui-widget-header" role="tablist">
            <li id="tab-important-li" class="ui-tabs-selected ui-state-active" role="tab"><a href="#tab-important">重要</a></li>
            <li id="tab-deadline-li" class="ui-state-default" role="tab"><a href="#tab-deadline">期限あり</a></li>
          </ul>
          <div class="ui-tabs-panels">
            <div id="tab-important" class="ui-tabs-panel ui-widget-content" style="display: block;">
              <ul class="ui-datalist-data">
                <li id="row-keiji-normal" class="ui-datalist-item"><span><span class="signPortal signPortalKeiji">掲示</span><span class="textDate">2099/11/05</span><a class="textTitle" href="#k1">休講代替のお知らせ</a><span class="textFrom">[教務課]</span></span></li>
                <li id="row-task-submitted" class="ui-datalist-item"><span><span class="signPortal signPortalKadai">課題</span><span class="textDate">2099/11/10</span><a class="textTitle" href="#t1">演習課題A</a><span class="textFrom">[データ科学入門]</span></span></li>
                <li id="row-enq-answered" class="ui-datalist-item"><span><span class="signPortal">アンケ</span><span class="textDate">2099/11/01</span><a class="textTitle" href="#q1">初回確認アンケート</a><span class="textFrom">[データ科学入門]</span></span></li>
              </ul>
            </div>
            <div id="tab-deadline" class="ui-tabs-panel ui-widget-content" style="display: none;">
              <ul class="ui-datalist-data">
                <li id="row-task-open" class="ui-datalist-item"><span><span class="signPortal signPortalKadai">課題</span><span class="textDate">2099/11/15</span><a class="textTitle" href="#t2">未提出レポートA</a><span class="textFrom">[法学基礎]</span></span></li>
              </ul>
            </div>
          </div>
        </div>
      </div>
      <div id="portalLessonList">
        <div class="lessonArea">
          <div class="lessonTitle">法学基礎</div>
          <div class="lessonKeijiArea"><div class="ui-panel-content">
            <p id="lesson-keiji-row"><span class="signPortal signPortalKeiji">掲示</span><span class="textDate">2099/11/06</span><a class="textTitle" href="#lk1">配布資料について</a></p>
          </div></div>
        </div>
      </div>
      <div id="mainWrapBottomPortal"></div>
    </body></html>`;
    return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html });
  });

  await page.route("https://ksmapy.kokugakuin.ac.jp/__e2e__/profile-completed**", (route) => {
    const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>K-SMAPY profile</title></head><body>
      <div id="funcForm"><div class="cpTopArea"><span class="cpTgtName">データ科学入門 【火曜1限】</span></div>
      <table id="e2e-enq-done" class="enqHeaderGrid"><tbody><tr><td class="enqName"><a href="#e1">初回確認アンケート</a></td><td><span class="sign signAlreadyAns ans">回答済</span></td></tr></tbody></table>
      <div id="funcForm:gakKdiTstList"><table><tbody id="funcForm:gakKdiTstList_data">
        <tr id="e2e-prof-task-done" data-ri="0"><td class="colSize8">課題</td><td class="colSizeTitle"><a href="#p1">提出済み演習課題</a></td><td><span class="dateDisp">2099/11/10(火) 23:59</span></td><td><span class="sign">提出済</span></td></tr>
      </tbody></table></div></div>
    </body></html>`;
    return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html });
  });

  await page.goto("https://ksmapy.kokugakuin.ac.jp/__e2e__/portal-newfeat");
  await page.waitForSelector("#unipa-portal-date-badges .unipa-portal-date-badge", { timeout: 10000 });
  await page.waitForSelector("#unipa-ext-tab-hidden-li", { timeout: 10000 });
  await page.waitForSelector("#unipa-ext-tab-submitted-li", { timeout: 10000 });

  // 1. 日付右側に公式デザイン(.signPortal)準拠の未提出・未回答バッジが表示され、日付文字・dateBtnAreaと重ならないこと
  const dateLayout = await page.evaluate(() => {
    const dateRect = document.getElementById("e2e-nf-datedisp")?.getBoundingClientRect();
    const badgesRect = document.getElementById("unipa-portal-date-badges")?.getBoundingClientRect();
    const btnRect = document.getElementById("e2e-nf-datebtnarea")?.getBoundingClientRect();
    const badges = Array.from(document.querySelectorAll("#unipa-portal-date-badges .unipa-portal-date-badge"));
    const firstCs = badges[0] ? getComputedStyle(badges[0]) : null;
    const texts = badges.map((el) => el.textContent.replace(/\s+/g, ""));
    return {
      dateRect,
      badgesRect,
      btnRect,
      texts,
      isSignPortal: badges.every((b) => b.classList.contains("signPortal")),
      borderRadius: firstCs?.borderRadius,
      borderWidth: firstCs?.borderTopWidth,
      borderStyle: firstCs?.borderTopStyle,
      hasTestsTab: Boolean(document.getElementById("unipa-ext-tab-tests-li"))
    };
  });
  assert.ok(dateLayout.badgesRect && dateLayout.dateRect, "日付バッジが描かれていること");
  assert.ok(dateLayout.badgesRect.left >= dateLayout.dateRect.right - 2, "バッジが日付の右側に配置されていること");
  assert.ok(dateLayout.badgesRect.right <= dateLayout.btnRect.left + 2, "日付右側バッジが dateBtnArea と重ならないこと");
  assert.equal(dateLayout.isSignPortal, true, "日付横バッジが公式 .signPortal クラスに準拠していること");
  assert.notEqual(dateLayout.borderRadius, "999px", "モダン角丸(999px)が廃止されていること");
  assert.equal(dateLayout.borderStyle, "solid");
  assert.equal(dateLayout.hasTestsTab, false, "テスト未取得時は公式UIに「テスト」タブを出さないこと");
  assert.ok(dateLayout.texts.some((t) => t.includes("1未提出")) && dateLayout.texts.some((t) => t.includes("1未回答")), `日付横の件数表示が不正: ${dateLayout.texts.join(",")}`);

  // 2. 公式一覧上で提出済課題・回答済アンケは非表示(.unipa-completed-hidden)になり、公式「提出済み」タブに課題が表示されること
  const rowChecks = await page.evaluate(() => {
    const normal = document.getElementById("row-keiji-normal");
    const taskDone = document.getElementById("row-task-submitted");
    const enqDone = document.getElementById("row-enq-answered");
    const lessonRow = document.getElementById("lesson-keiji-row");
    const keijiTrash = normal?.querySelector(".unipa-trash-btn")?.getBoundingClientRect();
    const keijiSign = normal?.querySelector(".signPortal")?.getBoundingClientRect();
    const lessonTrash = lessonRow?.querySelector(".unipa-trash-btn");
    return {
      normalCompleted: normal?.classList.contains("unipa-item-completed"),
      normalDisplay: normal ? getComputedStyle(normal).display : "",
      taskDoneDisplay: taskDone ? getComputedStyle(taskDone).display : "",
      enqDoneDisplay: enqDone ? getComputedStyle(enqDone).display : "",
      keijiTrashLeftOfSign: Boolean(keijiTrash && keijiSign && keijiTrash.right <= keijiSign.left + 2 && Math.abs(keijiTrash.top - keijiSign.top) < 16),
      keijiTrashSize: keijiTrash ? { w: Math.round(keijiTrash.width), h: Math.round(keijiTrash.height) } : null,
      hasLessonTrash: Boolean(lessonTrash)
    };
  });
  assert.equal(rowChecks.normalCompleted, false, "通常掲示には完了クラスが付かない");
  assert.notEqual(rowChecks.normalDisplay, "none", "通常掲示は引き続き一覧に表示されること");
  assert.equal(rowChecks.taskDoneDisplay, "none", "提出済み課題は公式通常一覧に表示しないこと");
  assert.equal(rowChecks.enqDoneDisplay, "none", "回答済みアンケートは公式通常一覧に表示しないこと");
  assert.equal(rowChecks.keijiTrashLeftOfSign, true, "「掲示」パネルすぐ左側にゴミ箱ボタンがあること");
  assert.ok(rowChecks.keijiTrashSize && rowChecks.keijiTrashSize.w >= 24 && rowChecks.keijiTrashSize.h >= 24, `ゴミ箱ボタンが24px以上であること: ${JSON.stringify(rowChecks.keijiTrashSize)}`);
  assert.equal(rowChecks.hasLessonTrash, true, "授業カード内掲示左側にもゴミ箱ボタンがあること");

  // 公式UIの「提出済み」タブを開くと提出済み課題がリスト表示されること
  await page.locator("#unipa-ext-tab-submitted-li a").click();
  const submittedTabState = await page.evaluate(() => ({
    tabLabel: document.getElementById("unipa-ext-tab-submitted-li")?.textContent?.trim(),
    visible: getComputedStyle(document.getElementById("unipa-ext-tab-submitted")).display,
    panelText: document.getElementById("unipa-ext-tab-submitted")?.textContent || ""
  }));
  assert.ok(submittedTabState.tabLabel?.includes("提出済み"), "公式UIに「提出済み」タブがあること");
  assert.equal(submittedTabState.visible, "block", "「提出済み」タブクリックで一覧パネルが表示されること");
  assert.ok(submittedTabState.panelText.includes("演習課題A"), "提出済み課題が公式「提出済み」タブにリストされること");
  assert.equal(submittedTabState.panelText.includes("初回確認アンケート"), false, "アンケートは提出済み課題タブに混ぜないこと");
  await page.locator("#tab-important-li a").click();

  // ダッシュボードのアンケートタブ(すべて含む)にも回答済アンケートは出さず、完了済みタブで緑表示を維持
  await page.locator('#unipa-learning-dashboard [role="tab"][data-unipa-tab="questionnaires"]').click();
  await page.locator('#unipa-learning-dashboard [data-unipa-control="q-all"]').click();
  const dashEnqAllText = await page.locator("#unipa-learning-dashboard .unipa-dashboard__content").textContent();
  assert.equal(dashEnqAllText?.includes("初回確認アンケート"), false, "ダッシュボード一覧にも回答済アンケートを表示しないこと");

  await page.locator('#unipa-learning-dashboard [role="tab"][data-unipa-tab="submitted"]').click();
  await page.waitForSelector("#unipa-learning-dashboard .unipa-task-card.tone-success", { timeout: 5000 });
  const dashCompletedBg = await page.evaluate(() => getComputedStyle(document.querySelector("#unipa-learning-dashboard .unipa-task-card.tone-success")).backgroundColor);
  assert.equal(dashCompletedBg, "rgb(230, 245, 236)", "ダッシュボード完了カードの背景色が DADS --unipa-success-soft になっていること");

  // 3. ゴミ箱クリック -> 非表示化 -> 公式「非表示」タブ＋ダッシュボード「非表示」タブ確認 -> 元に戻すで復帰
  await page.locator("#row-keiji-normal .unipa-trash-btn").click();
  await page.waitForFunction(() => document.getElementById("row-keiji-normal")?.classList.contains("unipa-user-hidden"), null, { timeout: 5000 });
  const keijiHiddenDisplay = await page.evaluate(() => getComputedStyle(document.getElementById("row-keiji-normal")).display);
  assert.equal(keijiHiddenDisplay, "none", "ゴミ箱クリックで行が display:none に隠れること");

  const tabTexts = await page.evaluate(() => ({
    officialTab: document.getElementById("unipa-ext-tab-hidden-li")?.textContent?.trim(),
    dashTab: document.querySelector('#unipa-learning-dashboard [data-unipa-tab="hidden"]')?.textContent?.trim()
  }));
  assert.equal(tabTexts.officialTab, "非表示 (1)", "公式タブ列の「非表示」タブに件数が反映されること");
  assert.equal(tabTexts.dashTab, undefined, "ダッシュボードタブ列に廃止済みの「非表示」タブが存在しないこと");

  // 公式「非表示」タブをクリックしてパネル内容と復元・往復切り替えを確認
  await page.locator("#unipa-ext-tab-hidden-li a").click();
  const officialHiddenState = await page.evaluate(() => ({
    hiddenVisible: getComputedStyle(document.getElementById("unipa-ext-tab-hidden")).display,
    importantVisible: getComputedStyle(document.getElementById("tab-important")).display,
    panelText: document.getElementById("unipa-ext-tab-hidden")?.textContent || ""
  }));
  assert.equal(officialHiddenState.hiddenVisible, "block", "公式「非表示」タブ選択でパネルが表示されること");
  assert.equal(officialHiddenState.importantVisible, "none", "公式「非表示」タブ選択中は「重要」パネルが隠れること");
  assert.ok(officialHiddenState.panelText.includes("休講代替のお知らせ"), "非表示にした掲示が公式「非表示」タブ内に表示されること");

  // 公式「非表示」タブから「元に戻す」で復帰し、公式「重要」タブへ戻せること
  await page.locator("#unipa-ext-tab-hidden .unipa-restore-btn").click();
  await page.waitForFunction(() => !document.getElementById("row-keiji-normal")?.classList.contains("unipa-user-hidden"), null, { timeout: 5000 });
  await page.locator("#tab-important-li a").click();
  const backImportantDisplay = await page.evaluate(() => getComputedStyle(document.getElementById("tab-important")).display);
  assert.equal(backImportantDisplay, "block", "公式「重要」タブへ戻せること");
  const restoredDisplay = await page.evaluate(() => getComputedStyle(document.getElementById("row-keiji-normal")).display);
  assert.notEqual(restoredDisplay, "none", "「元に戻す」後に公式行が再び表示されること");

  // 未回答アンケートをダッシュボード側ゴミ箱から非表示にすると日付右バッジの件数も即0未回答へ減ること
  await page.locator('#unipa-learning-dashboard [data-unipa-tab="questionnaires"]').click();
  await page.locator("#unipa-learning-dashboard .unipa-row-card .unipa-trash-btn").first().click();
  await page.waitForFunction(() => (document.getElementById("unipa-portal-date-badges")?.textContent || "").replace(/\s+/g, "").includes("0未回答"), null, { timeout: 5000 });

  // プロファイルページ遷移時にも .enqHeaderGrid / 提出済行へ .unipa-item-completed が付くこと
  await page.goto("https://ksmapy.kokugakuin.ac.jp/__e2e__/profile-completed");
  await page.waitForSelector("#e2e-enq-done.unipa-item-completed", { timeout: 10000 });
  const profileChecks = await page.evaluate(() => ({
    enqDone: document.getElementById("e2e-enq-done")?.classList.contains("unipa-item-completed"),
    enqTrash: Boolean(document.querySelector("#e2e-enq-done .unipa-trash-btn")),
    taskDone: document.getElementById("e2e-prof-task-done")?.classList.contains("unipa-item-completed")
  }));
  assert.equal(profileChecks.enqDone, true, "アンケートカード(.enqHeaderGrid)の回答済に完了色クラスが付くこと");
  assert.equal(profileChecks.enqTrash, true, "アンケートカード左側にもゴミ箱が付くこと");
  assert.equal(profileChecks.taskDone, true, "課題テーブルの提出済行に完了色クラスが付くこと");

  await page.close();
});

test("ダッシュボードOFF＋ダークモード時も日付右バッジ・公式非表示タブ・完了色が動作する", async (t) => {
  const savedSettings = await storageGet("unipa.settings");
  const savedDeadlines = await storageGet("unipa.deadline.entries");
  const savedQuestionnaires = await storageGet("unipa.questionnaire.entries");
  const savedSubmitted = await storageGet("submittedCache");
  const savedHidden = await storageGet("unipa.hidden.portal-items");

  t.after(async () => {
    await storageSet({ "unipa.settings": savedSettings || {} });
    if (savedDeadlines) await storageSet({ "unipa.deadline.entries": savedDeadlines });
    else await storageRemove("unipa.deadline.entries");
    if (savedQuestionnaires) await storageSet({ "unipa.questionnaire.entries": savedQuestionnaires });
    else await storageRemove("unipa.questionnaire.entries");
    if (savedSubmitted) await storageSet({ submittedCache: savedSubmitted });
    else await storageRemove("submittedCache");
    if (savedHidden) await storageSet({ "unipa.hidden.portal-items": savedHidden });
    else await storageRemove("unipa.hidden.portal-items");
  });

  await storageSet({
    "unipa.settings": {
      ...(savedSettings || {}),
      modernUiEnabled: true,
      themeMode: "dark",
      dashboardEnabled: false
    },
    "unipa.hidden.portal-items": {},
    submittedCache: {
      "dark-done-1": { id: "dark-done-1", type: "課題", title: "完了済みタスクD", lessonName: "美学入門", date: "2099/11/10(火) 23:59" }
    },
    "unipa.deadline.entries": {
      entries: [
        { id: "dark-open-1", type: "課題", title: "未提出タスクD", lessonName: "美学入門", date: "2099/11/15(日) 23:59", status: "unsubmitted" }
      ],
      fetchedAt: new Date().toISOString()
    },
    "unipa.questionnaire.entries": { entries: [], fetchedAt: new Date().toISOString() }
  });

  const page = await context.newPage();
  await page.route("https://ksmapy.kokugakuin.ac.jp/__e2e__/portal-dark-offdash**", (route) => {
    const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>K-SMAPY dark</title>
      <style>
        .signPortal { min-width: 9em; margin: 0 5px 5px 0; display: inline-block; text-align: center; background: #fff; border: 2px solid #c00; }
        .signPortalLetterSpace { letter-spacing: 1.5em; text-indent: 1.5em; }
        .textDate, .textFrom { color: #777777; }
      </style>
    </head><body>
      <div id="portalDate"><p><span class="dateDisp">2026/10/07(水)</span></p></div>
      <div id="portalSupport">
        <div class="ui-tabs ui-widget">
          <ul class="ui-tabs-nav"><li class="ui-tabs-selected ui-state-active"><a href="#tab-imp-dark">重要</a></li></ul>
          <div class="ui-tabs-panels"><div id="tab-imp-dark" class="ui-tabs-panel">
            <ul class="ui-datalist-data">
              <li id="dark-done-row" class="ui-datalist-item"><span><span class="signPortal signPortalKadai">課題</span><span class="textDate">2099/11/10</span><a class="textTitle" href="#d1">完了済みタスクD</a><span class="textFrom">[美学入門]</span></span></li>
              <li id="dark-open-row" class="ui-datalist-item"><span><span class="signPortal signPortalKadai">課題</span><span class="textDate">2099/11/15</span><a class="textTitle" href="#d3">未提出タスクD</a><span class="textFrom">[美学入門]</span></span></li>
              <li id="dark-keiji-row" class="ui-datalist-item"><span><span class="signPortal signPortalKeiji signPortalLetterSpace">掲示</span><span class="textDate">2099/11/06</span><a class="textTitle" href="#d2">試験日程のお知らせ</a><span class="textFrom">[教務課]</span></span></li>
            </ul>
          </div></div>
        </div>
      </div>
      <div id="mainWrapBottomPortal"></div>
    </body></html>`;
    return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html });
  });

  await page.goto("https://ksmapy.kokugakuin.ac.jp/__e2e__/portal-dark-offdash");
  await page.waitForSelector("#unipa-portal-date-badges .unipa-portal-date-badge", { timeout: 10000 });
  await page.waitForSelector("#unipa-ext-tab-hidden-li", { timeout: 10000 });

  const state = await page.evaluate(() => {
    const dash = document.getElementById("unipa-learning-dashboard");
    const badge = document.querySelector('#unipa-portal-date-badges [data-unipa-date-badge="tasks"]');
    const doneRow = document.getElementById("dark-done-row");
    const openRow = document.getElementById("dark-open-row");
    return {
      hasDash: Boolean(dash),
      badgeText: badge?.textContent?.replace(/\s+/g, ""),
      badgeBg: badge ? getComputedStyle(badge).backgroundColor : "",
      badgeRadius: badge ? getComputedStyle(badge).borderRadius : "",
      doneDisplay: doneRow ? getComputedStyle(doneRow).display : "",
      hasTrash: Boolean(openRow?.querySelector(".unipa-trash-btn")),
      hasHiddenTab: Boolean(document.getElementById("unipa-ext-tab-hidden-li")),
      hasSubmittedTab: Boolean(document.getElementById("unipa-ext-tab-submitted-li"))
    };
  });

  assert.equal(state.hasDash, false, "ダッシュボードOFF時は本体パネルを出さない");
  assert.equal(state.badgeText, "1未提出", "ダッシュボードOFF時も日付右側に未提出バッジを表示する");
  assert.equal(state.badgeBg, "rgb(24, 27, 34)", "ダークモード時の公式準拠日付バッジ背景が --unipa-surface-soft になっている");
  assert.notEqual(state.badgeRadius, "999px");
  assert.equal(state.doneDisplay, "none", "ダークモードでも完了済みタスクは公式一覧から隠れること");
  assert.equal(state.hasTrash, true);
  assert.equal(state.hasHiddenTab, true);
  assert.equal(state.hasSubmittedTab, true);

  // ダーク時の提出済みタブの完了緑行視認性を確認
  await page.locator("#unipa-ext-tab-submitted-li a").click();
  await page.waitForSelector("#unipa-ext-tab-submitted .unipa-hidden-official-row.is-submitted-entry", { timeout: 5000 });
  const darkSubRowBg = await page.evaluate(() => getComputedStyle(document.querySelector("#unipa-ext-tab-submitted .unipa-hidden-official-row.is-submitted-entry")).backgroundColor);
  assert.equal(darkSubRowBg, "rgb(22, 53, 31)", "ダーク時の公式「提出済み」タブ行背景が暗色緑になっていること");
  await page.locator('#portalSupport .ui-tabs-nav li:first-child a').click();

  // 2件を非表示にして公式「非表示」タブを開き、ダークモードの文字視認性とコンパクト間隔を検証
  await page.locator("#dark-open-row .unipa-trash-btn").click();
  await page.locator("#dark-keiji-row .unipa-trash-btn").click();
  await page.waitForFunction(() => (document.getElementById("unipa-ext-tab-hidden-li")?.textContent || "").includes("(2)"), null, { timeout: 5000 });
  await page.locator("#unipa-ext-tab-hidden-li a").click();
  await page.waitForSelector("#unipa-ext-tab-hidden .unipa-hidden-official-row", { timeout: 5000 });

  const hiddenStyle = await page.evaluate(() => {
    const panel = document.getElementById("unipa-ext-tab-hidden");
    const rows = Array.from(panel?.querySelectorAll(".unipa-hidden-official-row") || []);
    const row0 = rows[0];
    const row1 = rows[1];
    const titleEl = row0?.querySelector(".unipa-hidden-title");
    const dateEl = row0?.querySelector(".textDate");
    const fromEl = row0?.querySelector(".textFrom");
    const signEl = row0?.querySelector(".signPortal");
    const btnEl = row0?.querySelector(".unipa-restore-btn");
    const r0 = row0?.getBoundingClientRect();
    const r1 = row1?.getBoundingClientRect();
    return {
      panelBg: panel ? getComputedStyle(panel).backgroundColor : "",
      rowBg: row0 ? getComputedStyle(row0).backgroundColor : "",
      titleColor: titleEl ? getComputedStyle(titleEl).color : "",
      dateColor: dateEl ? getComputedStyle(dateEl).color : "",
      fromColor: fromEl ? getComputedStyle(fromEl).color : "",
      btnBg: btnEl ? getComputedStyle(btnEl).backgroundColor : "",
      btnColor: btnEl ? getComputedStyle(btnEl).color : "",
      signMinWidth: signEl ? getComputedStyle(signEl).minWidth : "",
      signWidth: signEl ? Math.round(signEl.getBoundingClientRect().width) : 999,
      rowHeight: r0 ? Math.round(r0.height) : 999,
      rowGap: r0 && r1 ? Math.round(r1.top - r0.bottom) : 999
    };
  });

  assert.equal(hiddenStyle.panelBg, "rgb(24, 27, 34)", "非表示タブ背景が暗色パネル面であること");
  assert.equal(hiddenStyle.rowBg, "rgb(32, 36, 45)", "非表示行カードがパネルより1段明るい暗色面で分離されること");
  assert.equal(hiddenStyle.titleColor, "rgb(228, 226, 233)", "非表示項目の題名が明るい本文色で読みやすいこと");
  assert.equal(hiddenStyle.dateColor, "rgb(194, 200, 214)", "非表示項目の日付が公式#777から明るいミュート色に上書きされていること");
  assert.equal(hiddenStyle.fromColor, "rgb(194, 200, 214)", "非表示項目の所属/科目が公式#777から明るいミュート色に上書きされていること");
  assert.equal(hiddenStyle.btnBg, "rgb(29, 57, 92)", "元に戻すボタン背景がプライマリソフト色で識別しやすいこと");
  assert.equal(hiddenStyle.btnColor, "rgb(214, 227, 255)", "元に戻すボタン文字が明るい高コントラスト色であること");
  assert.equal(hiddenStyle.signMinWidth, "0px", "非表示行バッジの公式min-width:9emが解除されていること");
  assert.ok(hiddenStyle.signWidth <= 72, `非表示行バッジがコンパクト幅に収まっていること: ${hiddenStyle.signWidth}`);
  assert.ok(hiddenStyle.rowHeight <= 48, `非表示行がコンパクトな高さに詰まっていること: ${hiddenStyle.rowHeight}`);
  assert.ok(hiddenStyle.rowGap <= 8, `非表示行同士の間隔が詰まっていること: ${hiddenStyle.rowGap}`);

  await page.close();
});

test("時間別授業レイアウト: 3列ボックス表示・10列まで拡張しても崩れず機能維持・OFFでパネル復帰", async (t) => {
  const savedSettings = await storageGet("unipa.settings");
  t.after(async () => {
    await storageSet({ "unipa.settings": savedSettings || {} });
  });

  await storageSet({
    "unipa.settings": {
      ...(savedSettings || {}),
      modernUiEnabled: true,
      themeMode: "light",
      portalLessonBoxEnabled: true,
      portalLessonColumns: 3,
      courseColorCodingEnabled: true,
      showLessonMemo: true,
      showSyllabusButton: true,
      showClassProfileButton: true
    }
  });

  const page = await context.newPage();
  t.after(async () => { await page.close().catch(() => {}); });
  await page.setViewportSize({ width: 1280, height: 800 });

  await page.route("https://ksmapy.kokugakuin.ac.jp/__e2e__/portal-lesson-box**", (route) => {
    const courses = [
      "メディア論概説（基礎）", "西洋政治思想史Ｂ", "データ科学入門I", "比較政治制度論", "経済学基礎演習",
      "現代社会と法制度", "国際関係論入門", "英語リーディングII", "情報システム構成論", "日本文化史特講"
    ];
    const itemsHtml = courses.map((name, idx) => `
      <li class="ui-datalist-item">
        <div class="ui-panel ui-widget ui-widget-content ui-corner-all lessonArea">
          <div class="ui-panel-content ui-widget-content">
            <div class="lessonHead"><p><span class="period">0${Math.min(idx + 1, 9)}:50</span> - <span class="period">10:20</span></p></div>
            <div class="lessonMain">
              <p class="lessonTitle">${name}</p>
              <div class="lessonDetail"><p><a href="#prof" class="ui-commandlink ui-widget">担当教員${idx + 1}</a></p><div>${100 + idx}教室</div></div>
              <div class="ui-outputpanel ui-widget lessonBtnArea">
                <button type="button" class="ui-button ui-widget ui-state-default ui-corner-all ui-button-text-only e2e-btn-syllabus" onclick="window.__syllabusClicked=${idx}"><span class="ui-button-text ui-c">シラバス照会</span></button>
                <button type="button" class="ui-button ui-widget ui-state-default ui-corner-all ui-button-text-only cpBtnNew e2e-btn-cp" onclick="window.__cpClicked=${idx}"><span class="ui-button-text ui-c">クラスプロファイル</span></button>
              </div>
              <div class="ui-panel ui-widget ui-widget-content ui-corner-all lessonKeijiArea dispUpdateKeiji">
                <div class="ui-panel-content ui-widget-content">
                  ${idx === 0 ? '<p><span class="signPortal signPortalKeiji signPortalLetterSpace">掲示</span><span class="textDate">2099/11/05</span><a class="textTitle" href="#lk">配布プリント案内</a></p>' : ""}
                </div>
              </div>
              <input type="text" class="ui-inputfield ui-inputtext ui-widget ui-state-default dispJugyoMemo" placeholder="授業メモ"/>
              <button type="button" class="ui-button ui-widget ui-state-default inlineBlock"><span class="ui-button-text">保存</span></button>
            </div>
          </div>
        </div>
      </li>`).join("");

    const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>K-SMAPY lesson box</title>
      <style>
        body { margin: 0; }
        .portalSub { float: left; width: 26%; }
        .portalMain { margin-left: 27%; position: relative; }
        #portalSchedule2 h3 { margin-top: 5px; }
        #portalSchedule2 .lessonBtnArea { display: inline-block; position: absolute; right: 0; top: 0; min-width: auto; }
        #portalSchedule2 .lessonArea { border-bottom: dotted 1px #222222; margin-top: 5px; border-radius: 0; background: #fff; }
        .lessonHead { border-bottom: dashed 1px #222222; margin-bottom: 5px; }
        .lessonMain { position: relative; }
        .lessonTitle { font-size: 1.2em; font-weight: bold; width: 65%; }
        .lessonDetail { margin: 5px 20px 10px 25px; }
        .lessonKeijiArea { margin: 5px 20px 5px 25px; }
        .ui-outputpanel { min-width: 300px; }
        .dispJugyoMemo { margin-left: 25px; width: 80%; }
        .signPortal { min-width: 9em; display: inline-block; text-align: center; }
        .signPortalLetterSpace { letter-spacing: 1.5em; text-indent: 1.5em; }
        .ui-button { white-space: nowrap; }
      </style>
    </head><body>
      <div id="mainWrapBottomPortal"><div id="funcContent"><div id="portalCont"><div class="portalSub"><div class="portalSubDetail">情報</div></div><div class="portalMain">
        <div id="portalDate"><p><span class="dateDisp">2026/10/09(金)</span></p></div>
        <div id="portalSchedule2">
          <h3><span class="portalTitle">時間別</span></h3>
          <div class="ui-datalist ui-widget"><div class="ui-datalist-content ui-widget-content">
            <ul class="ui-datalist-data">${itemsHtml}</ul>
          </div></div>
        </div>
      </div></div></div></div>
    </body></html>`;
    return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html });
  });

  await page.goto("https://ksmapy.kokugakuin.ac.jp/__e2e__/portal-lesson-box");
  await page.waitForFunction(() => document.documentElement.dataset.unipaLessonBox === "true", null, { timeout: 10000 });
  await page.waitForSelector("#portalSchedule2 .lessonArea.unipa-course-colored", { timeout: 10000 });
  await page.waitForSelector("#portalSchedule2 .e2e-btn-syllabus.unipa-lesson-iconized", { timeout: 10000 });

  // 1. 既定3列ボックス表示・崩れなし・機能維持確認
  const layout3 = await page.evaluate(() => {
    const cards = Array.from(document.querySelectorAll("#portalSchedule2 .lessonArea"));
    const rects = cards.map((card) => {
      const r = card.getBoundingClientRect();
      const title = card.querySelector(".lessonTitle")?.getBoundingClientRect();
      const detail = card.querySelector(".lessonDetail")?.getBoundingClientRect();
      const btnArea = card.querySelector(".lessonBtnArea")?.getBoundingClientRect();
      const memo = card.querySelector(".dispJugyoMemo")?.getBoundingClientRect();
      return { card: r, title, detail, btnArea, memo, colored: card.classList.contains("unipa-course-colored") };
    });
    return {
      colsVar: document.documentElement.style.getPropertyValue("--unipa-lesson-cols"),
      tier: document.documentElement.dataset.unipaLessonColsTier,
      iconButtonsAttr: document.documentElement.dataset.unipaLessonIconButtons,
      docOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      hasKeijiTrash: Boolean(document.querySelector("#portalSchedule2 .lessonKeijiArea .unipa-trash-btn")),
      keijiFontSize: parseFloat(getComputedStyle(document.querySelector("#portalSchedule2 .lessonKeijiArea p")).fontSize || "0"),
      keijiTitleFontSize: parseFloat(getComputedStyle(document.querySelector("#portalSchedule2 .lessonKeijiArea .textTitle")).fontSize || "0"),
      syllabusIconized: document.querySelector("#portalSchedule2 .e2e-btn-syllabus")?.classList.contains("unipa-lesson-iconized"),
      syllabusHasSvg: Boolean(document.querySelector("#portalSchedule2 .e2e-btn-syllabus .unipa-lesson-btn-svg")),
      syllabusWidth: document.querySelector("#portalSchedule2 .e2e-btn-syllabus")?.getBoundingClientRect()?.width || 0,
      syllabusLabel: document.querySelector("#portalSchedule2 .e2e-btn-syllabus")?.getAttribute("aria-label") || document.querySelector("#portalSchedule2 .e2e-btn-syllabus")?.title || "",
      cpIconized: document.querySelector("#portalSchedule2 .e2e-btn-cp")?.classList.contains("unipa-lesson-iconized"),
      cpHasSvg: Boolean(document.querySelector("#portalSchedule2 .e2e-btn-cp .unipa-lesson-btn-svg")),
      cpWidth: document.querySelector("#portalSchedule2 .e2e-btn-cp")?.getBoundingClientRect()?.width || 0,
      rects
    };
  });

  assert.equal(layout3.colsVar, "3", "既定列数CSS変数が3であること");
  assert.equal(layout3.tier, "normal");
  assert.equal(layout3.iconButtonsAttr, "true", "既定で時間割ボタンアイコン化属性が付くこと");
  assert.equal(layout3.syllabusIconized, true, "シラバス照会ボタンがアイコン化されること");
  assert.equal(layout3.syllabusHasSvg, true);
  assert.ok(layout3.syllabusWidth > 0 && layout3.syllabusWidth <= 44, `アイコン化ボタン幅がコンパクトであること: ${layout3.syllabusWidth}`);
  assert.ok(layout3.syllabusLabel.includes("シラバス照会"), "アイコン化後もシラバス照会の識別テキストが維持されること");
  assert.equal(layout3.cpIconized, true, "クラスプロファイルボタンがアイコン化されること");
  assert.equal(layout3.cpHasSvg, true);
  assert.ok(layout3.cpWidth > 0 && layout3.cpWidth <= 44, `CPアイコンボタン幅がコンパクトであること: ${layout3.cpWidth}`);
  assert.ok(layout3.keijiFontSize >= 14, `時間別パネル内掲示文字が拡大 (>=14px) されていること: ${layout3.keijiFontSize}`);
  assert.ok(layout3.keijiTitleFontSize >= 14, `時間別パネル内掲示リンク文字が拡大 (>=14px) されていること: ${layout3.keijiTitleFontSize}`);
  assert.equal(layout3.docOverflow, false, "3列時に横はみ出しがないこと");
  assert.equal(layout3.hasKeijiTrash, true, "ボックス表示でも授業内掲示のゴミ箱アイコンが維持されること");
  assert.equal(layout3.rects.length, 10);
  // 1行目 0,1,2 が同じ行・非重複、3 は2行目
  assert.ok(Math.abs(layout3.rects[0].card.top - layout3.rects[2].card.top) < 4, "1行目に横に3つ並ぶこと");
  assert.ok(layout3.rects[3].card.top >= layout3.rects[0].card.bottom - 1, "4個目は2行目に折り返すこと");
  for (let i = 0; i < 2; i += 1) {
    assert.ok(layout3.rects[i].card.right <= layout3.rects[i + 1].card.left + 1, `3列目の隣同士[${i}]-[${i + 1}]が重ならないこと`);
  }
  for (const [i, item] of layout3.rects.entries()) {
    assert.equal(item.colored, true, `ボックス[${i}]の科目カラー上辺維持`);
    assert.ok(item.btnArea.left >= item.title.right - 2, `ボックス[${i}]でアイコンボタンが科目名横に並び重ならないこと`);
    assert.ok(item.detail.left >= item.btnArea.right - 2, `ボックス[${i}]で教員・教室情報がボタン右横に並び重ならないこと`);
    assert.ok(item.btnArea.right <= item.card.right + 1.5, `ボックス[${i}]でボタン領域が右にはみ出さないこと`);
    assert.ok(item.memo.right <= item.card.right + 1.5, `ボックス[${i}]で授業メモ欄が右にはみ出さないこと`);
  }

  // ボタン・メモ操作が機能すること
  await page.locator("#portalSchedule2 .e2e-btn-syllabus").first().click();
  await page.locator("#portalSchedule2 .dispJugyoMemo").first().fill("メモテスト");
  const funcCheck = await page.evaluate(() => ({
    clicked: window.__syllabusClicked,
    memoVal: document.querySelector("#portalSchedule2 .dispJugyoMemo")?.value
  }));
  assert.equal(funcCheck.clicked, 0, "ボックス内のシラバス照会ボタンが正常動作すること");
  assert.equal(funcCheck.memoVal, "メモテスト", "ボックス内の授業メモ入力が正常動作すること");

  // 2. Popup で 10 列へ拡張（ページ無再読込での即反映・全10個横並び＆非重なり＆非はみ出し）
  const popup = await context.newPage();
  t.after(async () => { await popup.close().catch(() => {}); });
  await popup.goto(`chrome-extension://${extensionId}/src/popup/popup.html`);
  await popup.locator("#tab-tasks").click();
  await popup.locator('#panel-tasks details[data-detail-group="true"] summary', { hasText: "授業カード" }).click();
  await popup.waitForSelector("#portalLessonColumns", { timeout: 10000 });
  const initControls = await popup.evaluate(() => ({
    checked: document.getElementById("portalLessonBoxEnabled")?.checked,
    cols: document.getElementById("portalLessonColumns")?.value
  }));
  assert.equal(initControls.checked, true);
  assert.equal(initControls.cols, "3");

  await popup.fill("#portalLessonColumns", "10");
  await page.waitForFunction(() =>
    document.documentElement.style.getPropertyValue("--unipa-lesson-cols") === "10" &&
    document.documentElement.dataset.unipaLessonColsTier === "ultra", null, { timeout: 10000 });

  const layout10 = await page.evaluate(() => {
    const cards = Array.from(document.querySelectorAll("#portalSchedule2 .lessonArea")).map((card) => ({
      card: card.getBoundingClientRect(),
      detail: card.querySelector(".lessonDetail")?.getBoundingClientRect(),
      btnArea: card.querySelector(".lessonBtnArea")?.getBoundingClientRect(),
      memo: card.querySelector(".dispJugyoMemo")?.getBoundingClientRect()
    }));
    return {
      docOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      cards
    };
  });
  assert.equal(layout10.docOverflow, false, "10列拡張時もページ全体が横にはみ出さないこと");
  const tops = layout10.cards.map((c) => c.card.top);
  assert.ok(Math.max(...tops) - Math.min(...tops) < 6, "10列指定で10個すべてが横に並ぶこと");
  for (let i = 0; i < 9; i += 1) {
    assert.ok(layout10.cards[i].card.right <= layout10.cards[i + 1].card.left + 1, `10列表示で隣接ボックス[${i}]-[${i + 1}]が重ならないこと`);
  }
  for (const [i, item] of layout10.cards.entries()) {
    assert.ok(item.card.width >= 60, `10列時もボックス[${i}]が極端に潰れない幅を持つこと: ${item.card.width}`);
    assert.ok(item.btnArea.top >= item.detail.bottom - 2, `10列時もボックス[${i}]でボタンと詳細が重ならないこと`);
    assert.ok(item.btnArea.right <= item.card.right + 2, `10列時もボックス[${i}]でボタンがボックスからはみ出さないこと`);
    assert.ok(item.memo.right <= item.card.right + 2, `10列時もボックス[${i}]でメモがボックスからはみ出さないこと`);
  }
  await page.locator("#portalSchedule2 .e2e-btn-cp").nth(9).click();
  assert.equal(await page.evaluate(() => window.__cpClicked), 9, "10列目ボックスのクラスプロファイルボタンがクリックできること");

  // ダークモード下でもボックス背景色が暗色面トークンで統一され、アイコンボタンも表示維持されること
  await popup.locator("#tab-today").click();
  await popup.locator('#panel-today details[data-detail-group="true"] summary', { hasText: "外観・配色" }).click();
  await popup.selectOption("#themeMode", "dark");
  await page.waitForFunction(() => document.documentElement.dataset.unipaThemeMode === "dark", null, { timeout: 10000 });
  const darkBoxBg = await page.evaluate(() => getComputedStyle(document.querySelector("#portalSchedule2 .lessonArea")).backgroundColor);
  assert.equal(darkBoxBg, "rgb(32, 36, 45)", "ダークモード時の授業ボックス背景が暗色面(--unipa-surface-raised)になっていること");

  // 2.5 Popup でボタンアイコン化を OFF にすると即文字ボタンへ戻り、再度 ON にするとアイコンへ戻ること
  await popup.locator("#tab-tasks").click();
  await popup.uncheck("#portalLessonButtonIconsEnabled");
  await page.waitForFunction(() => !document.documentElement.dataset.unipaLessonIconButtons && !document.querySelector("#portalSchedule2 .e2e-btn-syllabus.unipa-lesson-iconized"), null, { timeout: 10000 });
  const textBtnState = await page.evaluate(() => ({
    hasSvg: Boolean(document.querySelector("#portalSchedule2 .e2e-btn-syllabus .unipa-lesson-btn-svg")),
    width: document.querySelector("#portalSchedule2 .e2e-btn-syllabus")?.getBoundingClientRect()?.width || 0,
    text: document.querySelector("#portalSchedule2 .e2e-btn-syllabus")?.textContent?.trim() || ""
  }));
  assert.equal(textBtnState.hasSvg, false, "アイコン化OFFでSVGが外れること");
  assert.ok(textBtnState.width > 50, `アイコン化OFFで通常テキストボタン幅へ戻ること: ${textBtnState.width}`);
  assert.ok(textBtnState.text.includes("シラバス照会"));
  await popup.check("#portalLessonButtonIconsEnabled");
  await page.waitForFunction(() => document.documentElement.dataset.unipaLessonIconButtons === "true", null, { timeout: 10000 });
  await page.waitForSelector("#portalSchedule2 .e2e-btn-syllabus.unipa-lesson-iconized", { timeout: 10000 });

  // 3. Popup でボックス表示を OFF にすると列数行が薄くなり(is-dimmed)かつ無効+理由明示、ポータルは縦パネル表示に戻るがアイコン・掲示拡大は維持されること
  await popup.uncheck("#portalLessonBoxEnabled");
  await popup.waitForFunction(() => {
    const col = document.getElementById("portalLessonColumns");
    return col?.disabled === true && Boolean(col?.closest("label")?.classList.contains("is-dimmed"));
  }, null, { timeout: 10000 });
  await page.waitForFunction(() => !document.documentElement.dataset.unipaLessonBox, null, { timeout: 10000 });
  const panelLayout = await page.evaluate(() => {
    const cards = Array.from(document.querySelectorAll("#portalSchedule2 .lessonArea")).map((card) => card.getBoundingClientRect());
    return {
      row0Top: cards[0].top,
      row0Bottom: cards[0].bottom,
      row1Top: cards[1].top,
      panelKeijiFont: parseFloat(getComputedStyle(document.querySelector("#portalSchedule2 .lessonKeijiArea p")).fontSize || "0"),
      panelSyllabusIconized: document.querySelector("#portalSchedule2 .e2e-btn-syllabus")?.classList.contains("unipa-lesson-iconized")
    };
  });
  assert.ok(panelLayout.row1Top >= panelLayout.row0Bottom - 1, "ボックス表示OFFで縦パネル表示に戻ること");
  assert.ok(panelLayout.panelKeijiFont >= 14, `従来パネル表示でも掲示文字が大きい(>=14px)こと: ${panelLayout.panelKeijiFont}`);
  assert.equal(panelLayout.panelSyllabusIconized, true, "従来パネル表示でもアイコン化が有効になること");

  await popup.close();
  await page.close();
});

test("更新ウィザード: 旧ViewState POSTを再発射せず、閉じた左ペインのまま高速巡回し、Error Pageで安全停止する", async (t) => {
  const prevSettings = await storageGet("unipa.settings");
  const prevEntries = await storageGet("unipa.questionnaire.entries");
  const prevCourseMap = await storageGet("unipa.questionnaire.course-map");
  const prevCourseState = await storageGet("unipa.profile.course-state");
  const prevWizard = await storageGet("unipa.update.wizard");

  t.after(async () => {
    if (prevSettings !== undefined) await storageSet({ "unipa.settings": prevSettings });
    if (prevEntries !== undefined) await storageSet({ "unipa.questionnaire.entries": prevEntries });
    else await storageRemove("unipa.questionnaire.entries");
    if (prevCourseMap !== undefined) await storageSet({ "unipa.questionnaire.course-map": prevCourseMap });
    else await storageRemove("unipa.questionnaire.course-map");
    if (prevCourseState !== undefined) await storageSet({ "unipa.profile.course-state": prevCourseState });
    else await storageRemove("unipa.profile.course-state");
    if (prevWizard !== undefined) await storageSet({ "unipa.update.wizard": prevWizard });
    else await storageRemove("unipa.update.wizard");
  });

  await storageSet({
    "unipa.settings": {
      ...(prevSettings || {}),
      extensionEnabled: true,
      dashboardEnabled: true,
      modernUiEnabled: true,
      wizardShowQuestionnaires: true,
      wizardShowProfile: true,
      wizardShowPortal: true,
      profileQuestionnaireCheckAll: true
    },
    "unipa.questionnaire.entries": { entries: [], fetchedAt: "" },
    "unipa.questionnaire.course-map": {},
    "unipa.profile.course-state": {},
    "unipa.update.wizard": null
  });

  let stalePostHit = false;
  const courseLinksHtml = (idx) => `
    <div id="funcLeftContent">
      <div class="yobiContArea">
        <div class="ui-panel-titlebar">月曜</div>
        <div class="ui-panel-content" style="display:none;">
          ${["科目A", "科目B", "科目C", "科目D"].map((name, i) =>
            `<a href="https://ksmapy.kokugakuin.ac.jp/__e2e__/wizard-profile?c=${i}&enq=1" class="${i === idx ? "targetClass" : ""}">${name}</a>`
          ).join("")}
        </div>
      </div>
    </div>`;

  const page = await context.newPage();
  await page.route("https://ksmapy.kokugakuin.ac.jp/__e2e__/wizard**", async (route) => {
    const reqUrl = new URL(route.request().url());
    const pathname = reqUrl.pathname;
    if (pathname.endsWith("/wizard-portal-cp")) {
      stalePostHit = true;
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>Error Page</title></head><body><div>別の画面で操作されたため、この画面の操作は無効となりました。</div><button type="button">ログイン</button></body></html>`
      });
    }
    if (pathname.endsWith("/wizard-portal")) {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>K-SMAPY wizard portal</title></head><body>
          <div id="portalDate"><span class="dateDisp">2026/10/22(木)</span></div>
          <div id="mainWrapBottomPortal"></div>
          <form id="menuForm" method="post" action="https://ksmapy.kokugakuin.ac.jp/__e2e__/wizard-enq">
            <input type="hidden" name="menuForm" value="menuForm">
            <input type="hidden" name="javax.faces.ViewState" value="portal-vs">
          </form>
          <div id="menu"><ul><li><a href="#" onclick="document.getElementById('menuForm').submit();return false;">アンケート回答</a></li></ul></div>
          <form id="funcForm" method="post" action="https://ksmapy.kokugakuin.ac.jp/__e2e__/wizard-portal-cp">
            <input type="hidden" name="javax.faces.ViewState" value="portal-vs">
            <a href="#" style="display:none" aria-label="クラスプロファイルトップ画面を表示します。" title="クラスプロファイルトップ画面を表示します。" onclick="addSubmitParam('funcForm',{'cpQuick':'1'}).submit('funcForm');return false;"></a>
            <button type="button" class="cpBtnNew" onclick="location.href='https://ksmapy.kokugakuin.ac.jp/__e2e__/wizard-profile?c=0'">クラスプロファイル</button>
          </form>
        </body></html>`
      });
    }
    if (pathname.endsWith("/wizard-enq")) {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>K-SMAPY wizard enq</title></head><body>
          <div id="headerForm"><header><a id="headerForm:logo" href="https://ksmapy.kokugakuin.ac.jp/__e2e__/wizard-portal">TOP</a></header></div>
          <form id="menuForm" method="post" action="https://ksmapy.kokugakuin.ac.jp/__e2e__/wizard-enq"><input type="hidden" name="javax.faces.ViewState" value="enq-vs"></form>
          <div class="enqHeaderGrid"><span class="enqName">授業アンケート</span><span class="sign">未回答</span><span class="kigen">2099/12/31 23:59</span></div>
        </body></html>`
      });
    }
    if (pathname.endsWith("/wizard-profile")) {
      const idx = Number(reqUrl.searchParams.get("c") || "0");
      const enq = reqUrl.searchParams.get("enq") === "1";
      const name = ["科目A", "科目B", "科目C", "科目D"][idx] || "科目A";
      const enqContent = !enq && idx === 0
        ? `<div id="funcContent"><a class="cpFuncPanel pnlXuk012" href="https://ksmapy.kokugakuin.ac.jp/__e2e__/wizard-profile?c=0&enq=1">アンケート回答</a></div>`
        : idx === 1
          ? `<div id="funcContent"><div class="enqHeaderGrid"><span class="enqName">授業アンケート</span><span class="sign">未回答</span><span class="kigen">2099/12/31 23:59</span></div></div>`
          : `<div id="funcContent"><div>対象データがありません。</div></div>`;
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>K-SMAPY wizard profile</title></head><body>
          <div id="headerForm"><header><a id="headerForm:logo" href="https://ksmapy.kokugakuin.ac.jp/__e2e__/wizard-portal">TOP</a></header></div>
          <form id="menuForm"></form>
          <div class="cpTopArea"><span class="cpTgtName">${name}</span></div>
          ${courseLinksHtml(idx)}
          ${enqContent}
        </body></html>`
      });
    }
    if (pathname.endsWith("/wizard-error")) {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>Error Page</title></head><body><div>別の画面で操作されたため、この画面の操作は無効となりました。</div><button type="button">ログイン</button></body></html>`
      });
    }
    return route.fulfill({ status: 404, body: "not found" });
  });

  const startedAt = Date.now();
  await page.goto("https://ksmapy.kokugakuin.ac.jp/__e2e__/wizard-portal");
  await page.waitForSelector('#unipa-learning-dashboard button', { timeout: 10000 });
  await page.evaluate(() => {
    const btn = Array.from(document.querySelectorAll("#unipa-learning-dashboard button")).find((b) => (b.textContent || "").trim() === "課題検索");
    btn?.click();
  });

  try {
    await page.waitForSelector("#unipa-update-wizard.is-complete", { timeout: 15000 });
  } catch (err) {
    const diag = {
      url: page.url(),
      wizardHtml: await page.evaluate(() => document.getElementById("unipa-update-wizard")?.outerHTML || null).catch(() => null),
      wizState: await storageGet("unipa.update.wizard").catch(() => null),
      courseState: await storageGet("unipa.profile.course-state").catch(() => null)
    };
    throw new Error(`${err.message} | DIAG=${JSON.stringify(diag)}`);
  }
  const elapsedMs = Date.now() - startedAt;

  assert.equal(stalePostHit, false, "別画面からの旧ViewState POST再発射が一切発生していないこと");
  assert.ok(elapsedMs < 8000, `閉じたアコーディオンでも展開待ちなしで全科目・全ステップが高速完走すること: ${elapsedMs}ms`);

  const mapped = await storageGet("unipa.questionnaire.course-map");
  const wizAfter = await storageGet("unipa.update.wizard");
  assert.equal(Object.values(mapped || {}).includes("科目B"), true, "巡回中にアンケート対応科目(科目B)を学習していること");
  assert.equal(wizAfter?.active, false, "完了後にactiveがfalseで保存されていること");

  // Error Page に遭遇した際に正しくエラーパネルを出して停止すること
  const tabTok = await page.evaluate(() => sessionStorage.getItem("unipa.update.wizard.tab-token"));
  await storageSet({
    "unipa.update.wizard": {
      active: true,
      tabToken: tabTok,
      stepIndex: 1,
      steps: [{ route: "questionnaires", label: "アンケート" }, { route: "profile", label: "クラスプロファイル" }],
      completed: {}
    }
  });
  await page.goto("https://ksmapy.kokugakuin.ac.jp/__e2e__/wizard-error");
  await page.waitForSelector("#unipa-update-wizard.is-error", { timeout: 10000 });
  const errState = await storageGet("unipa.update.wizard");
  assert.equal(errState?.active, false);
  assert.equal(errState?.stopReason, "conflict-error");

  await page.close();
});

test("テスト収集＆公式「テスト」タブ表示(アンケ/課題テスト非混入)・特定前アンケ重複自動削除", async (t) => {
  const savedSettings = await storageGet("unipa.settings");
  const savedQuests = await storageGet("unipa.questionnaire.entries");
  const savedTests = await storageGet("unipa.test.entries");
  const savedCourseMap = await storageGet("unipa.questionnaire.course-map");
  const savedDeadlines = await storageGet("unipa.deadline.entries");
  const savedSubmitted = await storageGet("submittedCache");
  const savedHidden = await storageGet("unipa.hidden.portal-items");

  t.after(async () => {
    await storageSet({ "unipa.settings": savedSettings || {} });
    if (savedQuests !== undefined) await storageSet({ "unipa.questionnaire.entries": savedQuests });
    else await storageRemove("unipa.questionnaire.entries");
    if (savedTests !== undefined) await storageSet({ "unipa.test.entries": savedTests });
    else await storageRemove("unipa.test.entries");
    if (savedCourseMap !== undefined) await storageSet({ "unipa.questionnaire.course-map": savedCourseMap });
    else await storageRemove("unipa.questionnaire.course-map");
    if (savedDeadlines !== undefined) await storageSet({ "unipa.deadline.entries": savedDeadlines });
    else await storageRemove("unipa.deadline.entries");
    if (savedSubmitted !== undefined) await storageSet({ submittedCache: savedSubmitted });
    else await storageRemove("submittedCache");
    if (savedHidden !== undefined) await storageSet({ "unipa.hidden.portal-items": savedHidden });
    else await storageRemove("unipa.hidden.portal-items");
  });

  await storageSet({
    "unipa.settings": {
      ...(savedSettings || {}),
      portalConsolidationEnabled: true,
      dashboardEnabled: false,
      modernUiEnabled: true,
      themeMode: "light"
    },
    "unipa.questionnaire.entries": {
      entries: [
        {
          id: "q-unscoped-old",
          type: "アンケート",
          title: "第3回講義小テストアンケート",
          lessonName: "",
          category: "授業利用アンケート",
          date: "2099/11/28(土) 23:59",
          status: "unanswered",
          statusText: "未回答"
        },
        {
          id: "q-scoped-new",
          type: "アンケート",
          title: "第3回講義小テストアンケート",
          lessonName: "法学総論",
          category: "授業利用アンケート",
          date: "2099/11/28(土) 23:59",
          status: "unanswered",
          statusText: "未回答"
        }
      ],
      fetchedAt: new Date().toISOString()
    },
    "unipa.questionnaire.course-map": {},
    "unipa.test.entries": { entries: [], fetchedAt: "" },
    "unipa.deadline.entries": { entries: [], fetchedAt: "" },
    submittedCache: {},
    "unipa.hidden.portal-items": {}
  });

  const page = await context.newPage();
  await page.route("https://ksmapy.kokugakuin.ac.jp/__e2e__/jga-test-list**", (route) => {
    return route.fulfill({
      status: 200,
      contentType: "text/html; charset=utf-8",
      body: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>クラスプロファイル テスト</title></head><body>
        <div id="funcForm">
          <div class="cpTopArea"><span class="cpTgtName">経済学概論 【水曜2限】</span></div>
          <div id="funcForm:testList">
            <table>
              <thead id="funcForm:testList_head"><tr>
                <th id="funcForm:testList:col_testGrp">テストグループ名</th>
                <th id="funcForm:testList:col_testName">テスト名</th>
                <th id="funcForm:testList:col_testjisStartDatetime">テスト開始日時</th>
                <th id="funcForm:testList:col_testjisEndDatetime">テスト終了日時</th>
                <th id="funcForm:testList:col_testStatus">ステータス</th>
                <th id="funcForm:testList:col_mjsCount">未提出</th>
              </tr></thead>
              <tbody id="funcForm:testList_data">
                <tr data-ri="0">
                  <td>確認テスト</td>
                  <td class="colSizeTestName"><a href="#t-open">中間理解度テスト</a></td>
                  <td>2099/10/01 09:00</td>
                  <td>2099/12/01(火) 23:59</td>
                  <td><span class="sign">受付中</span></td>
                  <td>○</td>
                </tr>
                <tr data-ri="1">
                  <td>確認テスト</td>
                  <td class="colSizeTestName"><a href="#t-done">第1回テスト</a></td>
                  <td>2099/09/01 09:00</td>
                  <td>2099/09/15(火) 23:59</td>
                  <td><span class="sign signTestEnd">テスト完了</span></td>
                  <td></td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </body></html>`
    });
  });

  await page.route("https://ksmapy.kokugakuin.ac.jp/__e2e__/portal-with-tests**", (route) => {
    return route.fulfill({
      status: 200,
      contentType: "text/html; charset=utf-8",
      body: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>K-SMAPY portal</title></head><body>
        <div id="portalDate"><p><span class="dateDisp">2026/10/07(水)</span></p></div>
        <div id="portalSupport">
          <div class="ui-tabs ui-widget">
            <ul class="ui-tabs-nav"><li class="ui-tabs-selected ui-state-active"><a href="#tab-imp">重要</a></li></ul>
            <div class="ui-tabs-panels"><div id="tab-imp" class="ui-tabs-panel"><ul class="ui-datalist-data"></ul></div></div>
          </div>
        </div>
        <div id="mainWrapBottomPortal"></div>
      </body></html>`
    });
  });

  // 1. クラスプロファイルテスト画面で自動収集
  await page.goto("https://ksmapy.kokugakuin.ac.jp/__e2e__/jga-test-list");
  for (let i = 0; i < 40; i += 1) {
    const saved = await storageGet("unipa.test.entries");
    if ((saved?.entries?.length || 0) >= 2) break;
    await page.waitForTimeout(150);
  }
  const collectedTests = await storageGet("unipa.test.entries");
  assert.equal(collectedTests?.entries?.length, 2, "テスト一覧ページから2件のテストが自動収集されること");

  // 2. ポータルを開き: アンケ重複1本化 + 公式「テスト」タブに未完了テストのみリスト + アンケ/課題を含まないこと
  await page.goto("https://ksmapy.kokugakuin.ac.jp/__e2e__/portal-with-tests");
  await page.waitForSelector("#unipa-ext-tab-tests-li", { timeout: 10000 });

  const checks = await page.evaluate(() => {
    const testTabLi = document.getElementById("unipa-ext-tab-tests-li");
    const testPanel = document.getElementById("unipa-ext-tab-tests");
    const impText = document.getElementById("tab-imp")?.textContent || "";
    const impMatchingCount = (impText.match(/第3回講義小テストアンケート/g) || []).length;
    const impTestRows = Array.from(document.querySelectorAll("#tab-imp .unipa-important-extra-row"))
      .filter((row) => row.textContent?.includes("中間理解度テスト"));
    return {
      testTabName: testTabLi?.textContent?.trim(),
      testPanelText: testPanel?.textContent || "",
      impMatchingCount,
      impHasExtraTest: impTestRows.length === 1
    };
  });

  const storedDeadlines = await storageGet("unipa.deadline.entries");
  const leakedToDeadlines = (Array.isArray(storedDeadlines) ? storedDeadlines : storedDeadlines?.entries || [])
    .some((e) => e?.title?.includes("中間理解度テスト"));

  assert.equal(checks.testTabName, "テスト", "テスト取得時、公式UIタブ名が「テスト」であること");
  assert.equal(checks.impMatchingCount, 1, "科目特定前の重複アンケートが削除され1件のみ表示されること");
  assert.equal(checks.impHasExtraTest, true, "未受験テストが重要タブ上部の追記行として表示されること");
  assert.equal(leakedToDeadlines, false, "クラスプロファイルのテストが課題ストレージへ混入しないこと");
  assert.ok(checks.testPanelText.includes("中間理解度テスト"), "未提出テストが公式UI「テスト」タブにリストされること");
  assert.equal(checks.testPanelText.includes("第1回テスト"), false, "テスト完了済みの項目はリストに表示しないこと");
  assert.equal(checks.testPanelText.includes("第3回講義小テストアンケート"), false, "アンケートのテストは公式「テスト」タブに含まないこと");

  const storedQuests = await storageGet("unipa.questionnaire.entries");
  assert.equal(storedQuests?.entries?.length, 1, "ストレージ内の科目特定前重複アンケート自体も確実に削除されること");
  assert.equal(storedQuests?.entries?.[0]?.lessonName, "法学総論");

  await page.close();
});

test("公式期限ありタブがDOM変化/rescan後も強制戻りせず維持され、もっと見る押下時に追記行が遅延・消滅なく同期される", async (t) => {
  const prevSettings = await storageGet("unipa.settings");
  const prevDeadlines = await storageGet("unipa.deadline.entries");
  const prevQuests = await storageGet("unipa.questionnaire.entries");

  t.after(async () => {
    await storageSet({ "unipa.settings": prevSettings || {} });
    if (prevDeadlines) await storageSet({ "unipa.deadline.entries": prevDeadlines });
    else await storageRemove("unipa.deadline.entries");
    if (prevQuests) await storageSet({ "unipa.questionnaire.entries": prevQuests });
    else await storageRemove("unipa.questionnaire.entries");
  });

  await storageSet({
    "unipa.settings": {
      ...(prevSettings || {}),
      modernUiEnabled: true,
      themeMode: "light",
      dashboardEnabled: false,
      portalConsolidationEnabled: true,
      showLegacyDeadlinePanel: true
    },
    "unipa.deadline.entries": {
      entries: [
        { id: "e2e-dead-1", type: "課題", title: "レポート課題Z", lessonName: "経済学入門", date: "2099/11/20(金) 23:59", status: "unsubmitted", sourceRoute: "portal" }
      ],
      fetchedAt: new Date().toISOString()
    },
    "unipa.questionnaire.entries": {
      entries: [
        { id: "e2e-quest-1", type: "アンケート", title: "中間アンケートZ", lessonName: "法学入門", date: "2099/11/18(水) 23:59", status: "unanswered", statusText: "未回答" }
      ],
      fetchedAt: new Date().toISOString()
    }
  });

  const page = await context.newPage();
  t.after(async () => { await page.close().catch(() => {}); });

  await page.route("https://ksmapy.kokugakuin.ac.jp/__e2e__/portal-tabs-more**", (route) => {
    const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>K-SMAPY portal tabs</title></head><body>
      <div id="portalDate"><p><span class="dateDisp">2026/10/09(金)</span></p></div>
      <div id="portalSupport">
        <div id="funcForm:j_idt176" class="ui-tabs ui-widget">
          <ul class="ui-tabs-nav" role="tablist">
            <li id="tab-imp-li" class="ui-tabs-selected ui-state-active" role="tab" aria-selected="true"><a href="#tab-imp">重要</a></li>
            <li id="tab-dead-li" class="ui-state-default" role="tab" aria-selected="false"><a href="#tab-dead">期限あり</a></li>
          </ul>
          <div class="ui-tabs-panels">
            <div id="tab-imp" class="ui-tabs-panel ui-widget-content" style="display: block;">
              <div class="ui-datalist"><div class="ui-datalist-content">
                <ul class="ui-datalist-data">
                  <li id="row-imp-1" class="ui-datalist-item"><span><span class="signPortal signPortalKeiji">掲示</span><span class="textDate">2099/11/05</span><a class="textTitle" href="#k1">公式重要掲示1</a><span class="textFrom">[教務課]</span></span></li>
                </ul>
              </div></div>
              <a id="e2e-show-more" href="#" class="ui-commandlink ui-widget">もっと見る</a>
            </div>
            <div id="tab-dead" class="ui-tabs-panel ui-widget-content ui-helper-hidden" aria-hidden="true" style="display: none;">
              <div class="ui-datalist"><div class="ui-datalist-content">
                <ul class="ui-datalist-data">
                  <li id="row-dead-1" class="ui-datalist-item"><span><span class="signPortal signPortalKadai">課題</span><span class="textDate">2099/11/20</span><a class="textTitle" href="#d1">期限あり課題1</a><span class="textFrom">[経済学入門]</span></span></li>
                </ul>
              </div></div>
            </div>
          </div>
        </div>
      </div>
      <div id="mainWrapBottomPortal"></div>
      <script>
        document.getElementById("e2e-show-more").addEventListener("click", function (ev) {
          ev.preventDefault();
          const list = document.querySelector("#tab-imp ul.ui-datalist-data");
          const wrap = list.parentElement;
          // PrimeFaces AJAX と同様にリストULを新しい要素で差し替える
          const next = document.createElement("ul");
          next.className = "ui-datalist-data";
          next.innerHTML = ''
            + '<li id="row-imp-1" class="ui-datalist-item"><span><span class="signPortal signPortalKeiji">掲示</span><span class="textDate">2099/11/05</span><a class="textTitle" href="#k1">公式重要掲示1</a><span class="textFrom">[教務課]</span></span></li>'
            + '<li id="row-imp-2" class="ui-datalist-item"><span><span class="signPortal signPortalKeiji">掲示</span><span class="textDate">2099/11/06</span><a class="textTitle" href="#k2">もっと見るで追加された掲示</a><span class="textFrom">[学生課]</span></span></li>';
          wrap.replaceChild(next, list);
        });
      </script>
    </body></html>`;
    return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html });
  });

  await page.goto("https://ksmapy.kokugakuin.ac.jp/__e2e__/portal-tabs-more");
  await page.waitForSelector('#tab-imp li.ui-datalist-item[data-unipa-extension="true"]', { timeout: 10000 });
  await page.waitForSelector("#unipa-ext-tab-hidden-li", { timeout: 10000 });

  // 1. 無関係なDOM更新が起きても既に追加済みの課題・アンケ行ノードが一度も消去再生成されないこと
  const preservedAfterMinorDom = await page.evaluate(async () => {
    const extNode = document.querySelector('#tab-imp li.ui-datalist-item[data-unipa-extension="true"]');
    const marker = document.createElement("span");
    marker.id = "e2e-minor-dom";
    marker.textContent = "ping";
    document.getElementById("portalSupport").appendChild(marker);
    await new Promise((r) => setTimeout(r, 350));
    const currentExtNode = document.querySelector('#tab-imp li.ui-datalist-item[data-unipa-extension="true"]');
    return extNode && extNode === currentExtNode;
  });
  assert.equal(preservedAfterMinorDom, true, "通常再描画時に追記済みアンケート・課題行ノードが消去・再作成されず保持されること");

  // 2. 「もっと見る」で PrimeFaces 同様に UL ごと置換されても 1500ms 待たず即時 (~400ms未満) で課題・アンケ・ゴミ箱が同期されること
  const t0 = Date.now();
  await page.locator("#e2e-show-more").click();
  await page.waitForFunction(() => {
    const impText = document.getElementById("tab-imp")?.textContent || "";
    const moreTrash = Boolean(document.querySelector("#row-imp-2 .unipa-trash-btn"));
    return impText.includes("もっと見るで追加された掲示")
      && impText.includes("レポート課題Z")
      && impText.includes("中間アンケートZ")
      && moreTrash;
  }, null, { timeout: 600 });
  const elapsed = Date.now() - t0;
  assert.ok(elapsed < 500, `もっと見る後に追記行・ゴミ箱の即時復元が完了すること (実測=${elapsed}ms)`);

  // 3. 「期限あり」タブへ移動した後、DOM変化/rescanが走っても「重要」タブへ強制戻りせず維持されること
  await page.locator("#tab-dead-li a").click();
  await page.evaluate(() => {
    // PrimeFaces tabChange後の部分DOM更新を模倣
    const li = document.createElement("li");
    li.id = "row-dead-2";
    li.className = "ui-datalist-item";
    li.innerHTML = '<span><span class="signPortal signPortalKadai">課題</span><span class="textDate">2099/11/21</span><a class="textTitle" href="#d2">追加期限課題</a><span class="textFrom">[法学入門]</span></span>';
    document.querySelector("#tab-dead ul.ui-datalist-data")?.appendChild(li);
  });
  await page.waitForTimeout(1800);
  const deadTabAfterRescan = await page.evaluate(() => ({
    deadActive: document.getElementById("tab-dead-li")?.classList.contains("ui-tabs-selected")
      || document.getElementById("tab-dead-li")?.classList.contains("ui-state-active"),
    impActive: document.getElementById("tab-imp-li")?.classList.contains("ui-tabs-selected")
      || document.getElementById("tab-imp-li")?.classList.contains("ui-state-active"),
    deadDisplay: getComputedStyle(document.getElementById("tab-dead")).display,
    impDisplay: getComputedStyle(document.getElementById("tab-imp")).display
  }));
  assert.equal(deadTabAfterRescan.deadActive, true, "rescan後も「期限あり」タブがアクティブのまま維持されること");
  assert.equal(deadTabAfterRescan.impActive, false, "「重要」タブに強制戻されないこと");
  assert.equal(deadTabAfterRescan.deadDisplay, "block", "「期限あり」パネルが表示されたまま維持されること");
  assert.equal(deadTabAfterRescan.impDisplay, "none", "「重要」パネルは非表示のまま維持されること");

  // 4. 自前「非表示」タブを開いてから「期限あり」へ切り替えた場合も「期限あり」が維持されること
  await page.locator("#unipa-ext-tab-hidden-li a").click();
  await page.waitForFunction(() => getComputedStyle(document.getElementById("unipa-ext-tab-hidden")).display === "block", null, { timeout: 5000 });
  await page.locator("#tab-dead-li a").click();
  await page.waitForTimeout(300);
  const backToDead = await page.evaluate(() => ({
    deadDisplay: getComputedStyle(document.getElementById("tab-dead")).display,
    hiddenDisplay: getComputedStyle(document.getElementById("unipa-ext-tab-hidden")).display,
    deadSelected: document.getElementById("tab-dead-li")?.getAttribute("aria-selected")
  }));
  assert.equal(backToDead.deadDisplay, "block", "拡張タブから「期限あり」タブへ直接切り替えられること");
  assert.equal(backToDead.hiddenDisplay, "none");
  assert.equal(backToDead.deadSelected, "true");

  await page.close();
});

test("実ブラウザー回帰: 回答中(.signAlreadyAns)非消去・掲示タイトル誤爆防止・テスト非表示種別維持・ポータル/プロファイル重複統合・設定dim正常化", async (t) => {
  const prevSettings = await storageGet("unipa.settings");
  const prevDeadlines = await storageGet("unipa.deadline.entries");
  const prevQuests = await storageGet("unipa.questionnaire.entries");
  const prevTests = await storageGet("unipa.test.entries");
  const prevHidden = await storageGet("unipa.hidden.portal-items");
  const prevSubmitted = await storageGet("submittedCache");

  t.after(async () => {
    await storageSet({ "unipa.settings": prevSettings || {} });
    if (prevDeadlines !== undefined) await storageSet({ "unipa.deadline.entries": prevDeadlines });
    else await storageRemove("unipa.deadline.entries");
    if (prevQuests !== undefined) await storageSet({ "unipa.questionnaire.entries": prevQuests });
    else await storageRemove("unipa.questionnaire.entries");
    if (prevTests !== undefined) await storageSet({ "unipa.test.entries": prevTests });
    else await storageRemove("unipa.test.entries");
    if (prevHidden !== undefined) await storageSet({ "unipa.hidden.portal-items": prevHidden });
    else await storageRemove("unipa.hidden.portal-items");
    if (prevSubmitted !== undefined) await storageSet({ submittedCache: prevSubmitted });
    else await storageRemove("submittedCache");
  });

  await storageSet({
    "unipa.settings": {
      ...(prevSettings || {}),
      modernUiEnabled: true,
      themeMode: "light",
      dashboardEnabled: true,
      smartModeEnabled: true,
      smartModePresetMigrated: true,
      portalConsolidationEnabled: true,
      showLegacyDeadlinePanel: true
    },
    "unipa.deadline.entries": {
      entries: [
        {
          id: "prof-dup-1",
          type: "課題",
          title: "【重要】期末考察レポート課題",
          lessonName: "法学概論",
          date: "2099/12/15 23:59",
          status: "unsubmitted",
          source: "profile",
          sourceRoute: "profile"
        }
      ],
      fetchedAt: new Date().toISOString()
    },
    "unipa.questionnaire.entries": {
      entries: [
        {
          id: "enq-in-prog-1",
          type: "アンケート",
          title: "第2回反応アンケート",
          lessonName: "経済学概論",
          date: "2099/12/20(日) 23:59",
          status: "in_progress",
          statusText: "回答中"
        }
      ],
      fetchedAt: new Date().toISOString()
    },
    "unipa.test.entries": {
      entries: [
        {
          id: "test-e2e-keep-1",
          type: "テスト",
          title: "中間理解テスト",
          lessonName: "経済学概論",
          date: "2099/12/18(金) 23:59",
          status: "unsubmitted",
          statusText: "受付中",
          source: "profile-test"
        }
      ],
      fetchedAt: new Date().toISOString()
    },
    "unipa.hidden.portal-items": {},
    submittedCache: {}
  });

  const page = await context.newPage();
  t.after(async () => { await page.close().catch(() => {}); });

  await page.route("https://ksmapy.kokugakuin.ac.jp/__e2e__/regression-portal**", (route) => {
    const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>K-SMAPY regression</title></head><body>
      <div id="portalDate"><p><span class="dateDisp">2026/10/10(土)</span></p></div>
      <div id="portalSupport">
        <div class="ui-tabs ui-widget">
          <ul class="ui-tabs-nav"><li class="ui-tabs-selected ui-state-active"><a href="#tab-imp">重要</a></li></ul>
          <div class="ui-tabs-panels"><div id="tab-imp" class="ui-tabs-panel"><ul class="ui-datalist-data">
            <li id="row-title-trap" class="ui-datalist-item"><span><span class="signPortal signPortalKeiji">掲示</span><span class="textDate">2099/12/01</span><a class="textTitle" href="#k">提出済み・回答済み扱いに関する重要なお知らせ</a><span class="textFrom">[教務課]</span></span></li>
            <li id="row-enq-in-progress" class="ui-datalist-item"><span><span class="signPortal">アンケ</span><span class="textDate">2099/12/20</span><a class="textTitle" href="#q">第2回反応アンケート</a><span class="sign signAlreadyAns">回答中</span><span class="textFrom">[経済学概論]</span></span></li>
            <li id="row-task-dup" class="ui-datalist-item"><span><span class="signPortal signPortalKadai">課題</span><span class="textDate">2099/12/15(火) 23:59</span><a class="textTitle" href="#t">期末考察レポート課題</a><span class="textFrom">[法学概論]</span></span></li>
          </ul></div></div>
        </div>
      </div>
      <div id="mainWrapBottomPortal"></div>
    </body></html>`;
    return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html });
  });

  await page.goto("https://ksmapy.kokugakuin.ac.jp/__e2e__/regression-portal");
  await page.waitForSelector("#unipa-ext-tab-tests-li", { timeout: 10000 });
  await page.waitForSelector('#tab-imp li.ui-datalist-item[data-unipa-extension="true"]', { timeout: 10000 });

  const portalAudit = await page.evaluate(() => {
    const trap = document.getElementById("row-title-trap");
    const inProg = document.getElementById("row-enq-in-progress");
    const impText = document.getElementById("tab-imp")?.textContent || "";
    const testSign = document.querySelector("#unipa-ext-tab-tests .signPortal.unipa-kind-test");
    const testSignStyle = testSign ? getComputedStyle(testSign) : null;
    const dashTasks = document.querySelectorAll("#unipa-learning-dashboard .unipa-task-card").length;
    return {
      trapHidden: trap ? getComputedStyle(trap).display === "none" : true,
      inProgHidden: inProg ? getComputedStyle(inProg).display === "none" : true,
      inProgCompleted: Boolean(inProg?.classList.contains("unipa-item-completed")),
      dupTaskOccurrences: (impText.match(/期末考察レポート課題/g) || []).length,
      dashTasks,
      testSignBg: testSignStyle?.backgroundColor || "",
      testSignBorderWidth: testSignStyle?.borderTopWidth || ""
    };
  });

  assert.equal(portalAudit.trapHidden, false, "タイトルに『提出済み・回答済み』語句を含む掲示を非表示にしないこと");
  assert.equal(portalAudit.inProgHidden, false, ".signAlreadyAns付きの『回答中』アンケートを非表示にしないこと");
  assert.equal(portalAudit.inProgCompleted, false, "『回答中』アンケートに完了色クラスを付けないこと");
  assert.equal(portalAudit.dashTasks, 1, "portal課題とprofile課題の表記揺れがダッシュボード上で1件へ統合されること");
  assert.notEqual(portalAudit.testSignBg, "rgba(0, 0, 0, 0)", "ライトモードの公式テストバッジにも背景色が付くこと");
  assert.equal(portalAudit.testSignBorderWidth, "1px", "ライトモードの公式テストバッジにも境界線が付くこと");

  // 公式テストタブを開いて非表示 -> 非表示タブで「テスト」種別保持を確認
  await page.locator("#unipa-ext-tab-tests-li a").click();
  await page.waitForSelector("#unipa-ext-tab-tests .unipa-trash-btn", { timeout: 5000 });
  await page.locator("#unipa-ext-tab-tests .unipa-trash-btn").first().click();
  await page.waitForFunction(() => (document.getElementById("unipa-ext-tab-hidden")?.textContent || "").includes("中間理解テスト"), null, { timeout: 5000 });

  const hiddenBadgeText = await page.evaluate(() =>
    document.querySelector("#unipa-ext-tab-hidden .unipa-hidden-official-row .signPortal")?.textContent?.trim()
  );
  assert.equal(hiddenBadgeText, "テスト", "テストタブから非表示にした項目は非表示タブでも『テスト』バッジで表示されること");

  // ポップアップUIのディミング整合確認 (smartModeEnabled=true でも dashboardEnabled=true なら dim しない)
  const popup = await context.newPage();
  t.after(async () => { await popup.close().catch(() => {}); });
  await popup.goto(`chrome-extension://${extensionId}/src/popup/popup.html?view=full`);
  await popup.locator("#toggleDetailsButton").click();
  await popup.waitForSelector("#dashboardShowTasks", { timeout: 5000 });
  const isTasksDimmed = await popup.evaluate(() =>
    Boolean(document.getElementById("dashboardShowTasks")?.closest("label")?.classList.contains("is-dimmed"))
  );
  assert.equal(isTasksDimmed, false, "dashboardEnabled=true のときは smartModeEnabled=true でも設定行を暗くしないこと");

  // ポップアップの設定検索バーで横断検索とクリア復帰を確認
  await popup.fill("#settingsSearchInput", "未受験テスト");
  const searchState = await popup.evaluate(() => ({
    countText: document.getElementById("settingsSearchCount")?.textContent?.trim() || "",
    showTestsVisible: !document.getElementById("dashboardShowTests")?.closest("label")?.hidden,
    darkVisible: !document.getElementById("themeMode")?.closest("label")?.hidden
  }));
  assert.ok(searchState.countText.includes("件"), "検索件数が表示されること");
  assert.equal(searchState.showTestsVisible, true, "設定検索で『未受験テスト』が表示されること");
  assert.equal(searchState.darkVisible, false, "無関係な設定項目は絞り込まれること");
  await popup.fill("#settingsSearchInput", "");
  const restoredSelectedTab = await popup.evaluate(() =>
    document.querySelector("[data-popup-tab][aria-selected='true']")?.dataset?.popupTab
  );
  assert.equal(restoredSelectedTab, "today", "検索欄を空に戻すとタブ状態が復元されること");
});

test("ダッシュボード側「テスト」統合・表現統一(提出・回答済み)・ダークモード課題/テスト色区別", async (t) => {
  const prevSettings = await storageGet("unipa.settings");
  const prevDeadlines = await storageGet("unipa.deadline.entries");
  const prevTests = await storageGet("unipa.test.entries");
  const prevHidden = await storageGet("unipa.hidden.portal-items");
  t.after(async () => {
    await storageSet({ "unipa.settings": prevSettings || {} });
    if (prevDeadlines !== undefined) await storageSet({ "unipa.deadline.entries": prevDeadlines });
    else await storageRemove("unipa.deadline.entries");
    if (prevTests !== undefined) await storageSet({ "unipa.test.entries": prevTests });
    else await storageRemove("unipa.test.entries");
    if (prevHidden !== undefined) await storageSet({ "unipa.hidden.portal-items": prevHidden });
    else await storageRemove("unipa.hidden.portal-items");
  });

  await storageSet({
    "unipa.settings": {
      ...(prevSettings || {}),
      themeMode: "dark",
      dashboardEnabled: true,
      dashboardShowTests: true,
      dashboardShowSubmitted: true,
      portalConsolidationEnabled: false
    },
    "unipa.deadline.entries": [
      { id: "dash-a-hid", type: "課題", title: "非表示課題B", lessonName: "統計学", date: "2099/12/23 23:59", source: "profile", sourceRoute: "profile" }
    ],
    "unipa.test.entries": {
      entries: [
        { id: "dash-t1", type: "テスト", title: "線形代数小テスト", lessonName: "線形代数", date: "2099/12/22 23:59", status: "unsubmitted", statusText: "受付中", source: "profile-test" },
        { id: "dash-t-hid", type: "テスト", title: "非表示テストA", lessonName: "統計学", date: "2099/12/24 23:59", status: "unsubmitted", statusText: "受付中", source: "profile-test" }
      ],
      fetchedAt: new Date().toISOString()
    },
    "unipa.hidden.portal-items": {
      "hid:task:非表示テストa|統計学": { key: "hid:task:非表示テストa|統計学", type: "テスト", title: "非表示テストA", lessonName: "統計学" },
      "hid:task:非表示課題b|統計学": { key: "hid:task:非表示課題b|統計学", type: "課題", title: "非表示課題B", lessonName: "統計学" }
    }
  });

  const page = await context.newPage();
  t.after(async () => { await page.close().catch(() => {}); });
  await page.route("https://ksmapy.kokugakuin.ac.jp/__e2e__/dash-test-dark**", (route) => {
    return route.fulfill({
      status: 200,
      contentType: "text/html; charset=utf-8",
      body: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>K-SMAPY dark test</title></head><body>
        <div id="portalDate"><p><span class="dateDisp">2026/10/10(土)</span></p></div>
        <div id="portalSupport">
          <div class="ui-tabs ui-widget">
            <ul class="ui-tabs-nav"><li class="ui-tabs-selected ui-state-active"><a href="#tab-imp">重要</a></li></ul>
            <div class="ui-tabs-panels"><div id="tab-imp" class="ui-tabs-panel"><ul class="ui-datalist-data"></ul></div></div>
          </div>
        </div>
        <div id="mainWrapBottomPortal"></div>
      </body></html>`
    });
  });

  await page.goto("https://ksmapy.kokugakuin.ac.jp/__e2e__/dash-test-dark");
  await page.waitForSelector("#unipa-tab-tests", { timeout: 10000 });
  // もっと見る等に相当する重要パネル DOM 更新を発生させても拡張タブ内行が消えないことを確認
  await page.evaluate(() => {
    const ul = document.querySelector("#tab-imp ul.ui-datalist-data");
    if (ul) {
      const li = document.createElement("li");
      li.className = "ui-datalist-item";
      li.textContent = "更新後追加掲示";
      ul.append(li);
    }
  });
  await page.waitForTimeout(450);

  const dashChecks = await page.evaluate(() => {
    const testTabText = document.getElementById("unipa-tab-tests")?.textContent?.trim() || "";
    const submittedTabText = document.getElementById("unipa-tab-submitted")?.textContent?.trim() || "";
    const testSign = document.querySelector("#unipa-ext-tab-hidden .signPortal.unipa-kind-test");
    const taskSign = document.querySelector("#unipa-ext-tab-hidden .signPortal.unipa-kind-task");
    return {
      testTabText,
      submittedTabText,
      overviewHasTest: (document.getElementById("unipa-learning-dashboard")?.textContent || "").includes("線形代数小テスト"),
      hiddenRowsAfterMutation: document.querySelectorAll("#unipa-ext-tab-hidden li.unipa-hidden-official-row").length,
      officialTestRowsAfterMutation: document.querySelectorAll("#unipa-ext-tab-tests li.unipa-hidden-official-row").length,
      testBg: testSign ? getComputedStyle(testSign).backgroundColor : "",
      taskBg: taskSign ? getComputedStyle(taskSign).backgroundColor : ""
    };
  });

  assert.ok(dashChecks.testTabText.includes("テスト"), "ダッシュボードに「テスト」タブがあること");
  assert.equal(dashChecks.submittedTabText, "提出・回答済み", "ダッシュボードの履歴タブ表現が『提出・回答済み』に統一されていること");
  assert.equal(dashChecks.overviewHasTest, true, "ダッシュボード概要内にも未受験テストが表示されること");
  assert.equal(dashChecks.hiddenRowsAfterMutation, 2, "portalConsolidationEnabled=false で再走査後も非表示タブの2行が消滅しないこと");
  assert.equal(dashChecks.officialTestRowsAfterMutation, 1, "portalConsolidationEnabled=false で再走査後も公式テストタブ行が消滅しないこと");
  assert.notEqual(dashChecks.testBg, dashChecks.taskBg, "ダークモードの拡張タブで「テスト」と「課題」のバッジ背景色が区別されていること");
});

test("ポータル新UI一式: 重要上部表示・期限あり横直行ボタン・履修授業ボックス化・月表示ダーク抑制・再描画無ループ", async (t) => {
  const prevSettings = await storageGet("unipa.settings");
  const prevDeadlines = await storageGet("unipa.deadline.entries");
  const prevQuests = await storageGet("unipa.questionnaire.entries");
  const prevTests = await storageGet("unipa.test.entries");
  t.after(async () => {
    await storageSet({ "unipa.settings": prevSettings || {} });
    if (prevDeadlines !== undefined) await storageSet({ "unipa.deadline.entries": prevDeadlines });
    else await storageRemove("unipa.deadline.entries");
    if (prevQuests !== undefined) await storageSet({ "unipa.questionnaire.entries": prevQuests });
    else await storageRemove("unipa.questionnaire.entries");
    if (prevTests !== undefined) await storageSet({ "unipa.test.entries": prevTests });
    else await storageRemove("unipa.test.entries");
  });

  await storageSet({
    "unipa.settings": {
      ...(prevSettings || {}),
      modernUiEnabled: true,
      themeMode: "dark",
      portalCleanupEnabled: true,
      portalConsolidationEnabled: true,
      portalLessonBoxEnabled: true,
      portalLessonColumns: 3,
      portalLessonButtonIconsEnabled: true,
      dashboardEnabled: true,
      dashboardShowTests: true
    },
    "unipa.deadline.entries": [
      { id: "e2e-task-1", type: "課題", title: "期末レポート課題X", lessonName: "日本文学史", date: "2099/12/25 23:59", status: "unsubmitted", source: "profile" },
      { id: "e2e-task-upcoming", type: "課題", title: "未来の受付開始前課題", lessonName: "国際政治B", date: "2099/12/30 23:59", startDate: "2099/11/23 12:50", status: "upcoming", statusText: "受付開始前", source: "profile" }
    ],
    "unipa.questionnaire.entries": {
      entries: [
        { id: "e2e-enq-1", type: "アンケート", title: "授業評価アンケートY", lessonName: "教育学基礎", date: "2099/12/24 23:59", status: "unanswered" }
      ],
      fetchedAt: new Date().toISOString()
    },
    "unipa.test.entries": {
      entries: [
        { id: "e2e-tst-1", type: "テスト", title: "単元確認テストZ", lessonName: "線形代数", date: "2099/12/23 23:59", status: "unsubmitted", source: "profile-test" }
      ],
      fetchedAt: new Date().toISOString()
    }
  });

  const page = await context.newPage();
  t.after(async () => { await page.close().catch(() => {}); });
  await page.route("https://ksmapy.kokugakuin.ac.jp/__e2e__/portal-v2-suite**", (route) => {
    return route.fulfill({
      status: 200,
      contentType: "text/html; charset=utf-8",
      body: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>K-SMAPY v2</title><style>
        .portalMain { margin-left: 220px; }
        .fc-event.eventJugyo { background-color: #ffffff; color: #000000; }
        .fc-event.eventKeijiAd { background-color: #cc0000; color: #ffffff; }
      </style></head><body>
        <div id="portalDate"><p><span class="dateDisp">2026/11/18(水)</span></p></div>
        <div class="portalSub unipa-user-hidden" style="display:none"></div>
        <div class="portalMain">
          <div id="portalSupport">
            <div class="ui-tabs ui-widget">
              <ul class="ui-tabs-nav">
                <li class="ui-tabs-selected ui-state-active"><a href="#tab-imp">重要</a></li>
                <li><a href="#tab-deadline">期限あり</a></li>
              </ul>
              <div class="ui-tabs-panels">
                <div id="tab-imp" class="ui-tabs-panel">
                  <ul class="ui-datalist-data">
                    <li id="official-imp-notice" class="ui-datalist-item"><a href="#">公式掲示お知らせ</a></li>
                  </ul>
                </div>
                <div id="tab-deadline" class="ui-tabs-panel">
                  <ul class="ui-datalist-data"></ul>
                </div>
              </div>
            </div>
          </div>
          <div id="portalSchedule2">
            <ul class="ui-datalist-data">
              <li class="ui-datalist-item">
                <div class="lessonArea" style="border-top: 3px solid #2b6cb0;">
                  <div class="lessonHead"><p><span class="period">10:30 - 12:00</span></p></div>
                  <div class="lessonMain">
                    <p class="lessonTitle">法学（日本国憲法）</p>
                    <div class="lessonDetail"><p>鈴木 繁元</p><div>2202教室（渋谷）</div></div>
                    <div class="lessonBtnArea">
                      <button type="button" class="ui-button"><span class="ui-button-text">シラバス照会</span></button>
                      <button type="button" class="ui-button"><span class="ui-button-text">クラスプロファイル</span></button>
                    </div>
                  </div>
                </div>
              </li>
            </ul>
          </div>
          <div id="portalLessonList">
            <ul class="ui-datalist-data">
              <li class="ui-datalist-item">
                <div class="lessonArea" style="border-top: 3px solid #2f855a;">
                  <div class="lessonHead"><p>金 1</p></div>
                  <div class="lessonMain">
                    <p class="lessonTitle">メディア論</p>
                    <div class="lessonDetail"><p>三谷 文栄</p><div>遠隔授業</div></div>
                    <div class="lessonKeijiArea"></div>
                    <div class="lessonBtnArea">
                      <button type="button" class="ui-button"><span class="ui-button-text">シラバス紹介</span></button>
                      <button type="button" class="ui-button cpBtnNew"><span class="ui-button-text">クラスプロファイル</span></button>
                    </div>
                  </div>
                </div>
              </li>
              <li class="ui-datalist-item">
                <div class="lessonArea" style="border-top: 3px solid #805ad5;">
                  <div class="lessonHead"><p>VOD</p></div>
                  <div class="lessonMain">
                    <p class="lessonTitle">ワークルール入門 【月曜日オンデマンド型授業】</p>
                    <div class="lessonDetail"><p>本久 洋一</p><div>遠隔授業</div></div>
                    <div class="lessonKeijiArea"><a href="#">授業掲示のお知らせ本文</a></div>
                    <div class="lessonBtnArea">
                      <button type="button" class="ui-button"><span class="ui-button-text">シラバス紹介</span></button>
                      <button type="button" class="ui-button cpBtnNew"><span class="ui-button-text">クラスプロファイル</span></button>
                    </div>
                  </div>
                </div>
              </li>
              <li class="ui-datalist-item">
                <div class="lessonArea" style="border-top: 3px solid #2b6cb0;">
                  <div class="lessonHead"><p>月 3</p></div>
                  <div class="lessonMain">
                    <p class="lessonTitle">国際政治Ｂ</p>
                    <div class="lessonDetail"><p>濱村 仁</p><div>1103教室（渋谷）</div></div>
                    <div class="lessonKeijiArea"></div>
                    <div class="lessonBtnArea">
                      <button type="button" class="ui-button"><span class="ui-button-text">シラバス紹介</span></button>
                      <button type="button" class="ui-button cpBtnNew"><span class="ui-button-text">クラスプロファイル</span></button>
                    </div>
                  </div>
                </div>
              </li>
            </ul>
          </div>
          <div id="cal" class="fc fc-unthemed">
            <div class="fc-view-container">
              <a class="fc-event fc-day-grid-event eventJugyo"><div class="fc-content"><span class="fc-title">授業イベント</span></div></a>
              <a class="fc-event fc-day-grid-event eventKeijiAd"><div class="fc-content"><span class="fc-title">期限・掲示イベント</span></div></a>
            </div>
          </div>
          <div id="mainWrapBottomPortal"></div>
        </div>
      </body></html>`
    });
  });

  await page.goto("https://ksmapy.kokugakuin.ac.jp/__e2e__/portal-v2-suite");
  await page.waitForSelector(".unipa-portal-nav-shortcut", { timeout: 10000 });
  await page.waitForSelector("#tab-imp .unipa-important-extra-row", { timeout: 10000 });
  await page.waitForSelector("#portalLessonList .unipa-lesson-weekday-header", { timeout: 10000 });

  // DOM 変異を追加発生させて無ループ・無増殖を確認
  await page.evaluate(() => {
    const dl = document.querySelector("#tab-deadline ul.ui-datalist-data");
    if (dl) {
      const li = document.createElement("li");
      li.className = "ui-datalist-item";
      li.textContent = "追加期限項目";
      dl.append(li);
    }
  });
  await page.waitForTimeout(450);

  const checks = await page.evaluate(() => {
    const impItems = Array.from(document.querySelectorAll("#tab-imp ul.ui-datalist-data > li.ui-datalist-item"));
    const officialIndex = impItems.findIndex((el) => el.id === "official-imp-notice");
    const extraIndices = impItems
      .map((el, idx) => (el.classList.contains("unipa-important-extra-row") ? idx : -1))
      .filter((idx) => idx >= 0);
    const navChildren = Array.from(document.querySelectorAll("#portalSupport .ui-tabs-nav > li"));
    const hiddenIdx = navChildren.findIndex((li) => li.id === "unipa-ext-tab-hidden-li");
    const shortcutTexts = navChildren
      .filter((li) => li.classList.contains("unipa-portal-nav-shortcut"))
      .map((li) => (li.textContent || "").trim());
    const shortcutJustify = document.querySelector(".unipa-portal-nav-shortcut > a.unipa-portal-nav-shortcut__link")
      ? getComputedStyle(document.querySelector(".unipa-portal-nav-shortcut > a.unipa-portal-nav-shortcut__link")).justifyContent
      : "";
    const lessonUl = document.querySelector("#portalLessonList ul.ui-datalist-data");
    const lessonDomTitles = Array.from(document.querySelectorAll("#portalLessonList ul.ui-datalist-data > li:not(.unipa-lesson-weekday-header)"))
      .map((li) => (li.querySelector(".lessonTitle")?.textContent || "").trim());
    const weekdayOrder = Array.from(document.querySelectorAll("#portalLessonList ul.ui-datalist-data > li"))
      .sort((a, b) => Number(getComputedStyle(a).order || 0) - Number(getComputedStyle(b).order || 0))
      .map((li) =>
        li.classList.contains("unipa-lesson-weekday-header")
          ? `H:${li.dataset.weekdayKey}`
          : `L:${(li.querySelector(".lessonTitle")?.textContent || "").trim()}`
      );
    const portalMain = document.querySelector(".portalMain");
    const iconBtns = Array.from(document.querySelectorAll("#portalLessonList .unipa-lesson-iconized"));
    const dayCardTitle = document.querySelector("#portalSchedule2 .lessonTitle")?.getBoundingClientRect();
    const dayCardBtns = document.querySelector("#portalSchedule2 .lessonBtnArea")?.getBoundingClientRect();
    const dayCardDetail = document.querySelector("#portalSchedule2 .lessonDetail")?.getBoundingClientRect();
    const lessCardTitle = document.querySelector("#portalLessonList .lessonTitle")?.getBoundingClientRect();
    const lessCardBtns = document.querySelector("#portalLessonList .lessonBtnArea")?.getBoundingClientRect();
    const lessCardDetail = document.querySelector("#portalLessonList .lessonDetail")?.getBoundingClientRect();

    const searchBtn = document.querySelector("#unipa-learning-dashboard .is-task-search-cta");
    const qCard = Array.from(document.querySelectorAll("#unipa-learning-dashboard .unipa-row-card"))
      .find((c) => (c.textContent || "").includes("授業評価アンケートY"));

    const jugyoEvent = document.querySelector(".fc-event.eventJugyo");
    const keijiEvent = document.querySelector(".fc-event.eventKeijiAd");
    const badge = document.querySelector("#unipa-portal-date-badges .unipa-portal-date-badge");
    const dashEl = document.getElementById("unipa-learning-dashboard");
    const dashStyle = dashEl ? getComputedStyle(dashEl) : null;
    const activeDashTab = document.querySelector("#unipa-learning-dashboard .unipa-tab.is-active");
    const activeTabStyle = activeDashTab ? getComputedStyle(activeDashTab) : null;
    const hasMetrics = Boolean(document.querySelector("#unipa-learning-dashboard .unipa-metrics, #unipa-learning-dashboard .unipa-metric"));
    const shortcutLi = document.getElementById("unipa-portal-shortcut-bulletin");
    const nonShortcutLi = navChildren.find((li) => !li.classList.contains("ui-state-active") && !li.classList.contains("unipa-portal-nav-shortcut"));
    const cpNewIconBtn = document.querySelector("#portalLessonList .cpBtnNew.unipa-lesson-iconized");
    const normalIconBtn = document.querySelector("#portalLessonList .unipa-lesson-iconized:not(.cpBtnNew)");

    return {
      officialIndex,
      extraIndices,
      hiddenIdx,
      shortcutTexts,
      shortcutJustify,
      shortcutIndices: navChildren
        .map((li, idx) => (li.classList.contains("unipa-portal-nav-shortcut") ? idx : -1))
        .filter((idx) => idx >= 0),
      weekdayOrder,
      lessonDomTitles,
      dayBtnsNextToTitle: Boolean(dayCardTitle && dayCardBtns && dayCardBtns.left >= dayCardTitle.right - 2),
      dayDetailNextToBtns: Boolean(dayCardBtns && dayCardDetail && dayCardDetail.left >= dayCardBtns.right - 2),
      lessBtnsNextToTitle: Boolean(lessCardTitle && lessCardBtns && lessCardBtns.left >= lessCardTitle.right - 2),
      lessDetailNextToBtns: Boolean(lessCardBtns && lessCardDetail && lessCardDetail.left >= lessCardBtns.right - 2),
      hasSearchBtn: Boolean(searchBtn),
      searchBtnText: (searchBtn?.textContent || "").trim(),
      searchBtnHeight: searchBtn ? Math.round(searchBtn.getBoundingClientRect().height) : 0,
      hasExtBadgeInDash: Boolean(document.getElementById("unipa-dashboard-badge")),
      qCardIsWarningNotDanger: Boolean(qCard && qCard.classList.contains("tone-warning") && !qCard.classList.contains("tone-danger")),
      dashBorderUniform: Boolean(
        dashStyle &&
        dashStyle.borderTopColor === dashStyle.borderLeftColor &&
        dashStyle.borderTopColor === dashStyle.borderRightColor &&
        dashStyle.borderTopColor === dashStyle.borderBottomColor
      ),
      activeTabFourBorders: Boolean(
        activeTabStyle &&
        activeTabStyle.borderTopWidth === "1px" &&
        activeTabStyle.borderBottomWidth === "1px" &&
        activeTabStyle.borderLeftWidth === "1px" &&
        activeTabStyle.borderRightWidth === "1px"
      ),
      hasMetrics,
      shortcutMatchesNeutralBg: Boolean(shortcutLi && nonShortcutLi && getComputedStyle(shortcutLi).backgroundColor === getComputedStyle(nonShortcutLi).backgroundColor),
      cpBtnNewMatchesNormal: Boolean(cpNewIconBtn && normalIconBtn && getComputedStyle(cpNewIconBtn).backgroundColor === getComputedStyle(normalIconBtn).backgroundColor),
      lessonGridDisplay: lessonUl ? getComputedStyle(lessonUl).display : "",
      portalMainMarginLeft: portalMain ? getComputedStyle(portalMain).marginLeft : "",
      iconBtnCount: iconBtns.length,
      iconSvgCount: document.querySelectorAll("#portalLessonList .unipa-lesson-iconized svg").length,
      jugyoBg: jugyoEvent ? getComputedStyle(jugyoEvent).backgroundColor : "",
      keijiBg: keijiEvent ? getComputedStyle(keijiEvent).backgroundColor : "",
      badgeHeight: badge ? Math.round(badge.getBoundingClientRect().height) : 0,
      hasUpcomingInImp: (document.getElementById("tab-imp")?.textContent || "").includes("未来の受付開始前課題")
    };
  });

  assert.equal(checks.extraIndices.length, 3, "アンケート・課題・テストの3件が重要タブに表示されること");
  assert.equal(checks.hasUpcomingInImp, false, "受付開始前課題は重要タブに表示されないこと");
  assert.ok(checks.officialIndex > Math.max(...checks.extraIndices), "重要タブ追加3件が既存の公式掲示行より上(先頭側)に表示されること");
  assert.deepEqual(checks.shortcutTexts, ["掲示", "クラスプロファイル", "アンケート"], "ダッシュボード表示時は「課題検索」の重複を除いた3ボタンが表示されること");
  assert.equal(checks.shortcutJustify, "center", "直行タブボタンの文字・アイコンが中央揃えになっていること");
  assert.ok(checks.hiddenIdx >= 0 && checks.shortcutIndices.every((idx) => idx > checks.hiddenIdx), "直行ショートカットが「非表示」タブの右隣以降に配置されること");
  assert.deepEqual(
    checks.weekdayOrder,
    ["H:月", "L:国際政治Ｂ", "L:ワークルール入門 【月曜日オンデマンド型授業】", "H:金", "L:メディア論"],
    "履修授業が月→金の曜日別に整理され、オンデマンドもタイトル末尾曜日を参照して月曜へ入ること"
  );
  assert.deepEqual(
    checks.lessonDomTitles,
    ["メディア論", "ワークルール入門 【月曜日オンデマンド型授業】", "国際政治Ｂ"],
    "UNIPAの未保存判定(collectData)を誤発火させないよう元の授業DOM順を変更しないこと"
  );
  assert.equal(checks.dayBtnsNextToTitle, true, "日表示: アイコンボタンが科目名の横に並ぶこと");
  assert.equal(checks.dayDetailNextToBtns, true, "日表示: 教授・教室名がボタンの右横に並ぶこと");
  assert.equal(checks.lessBtnsNextToTitle, true, "履修授業: アイコンボタンが科目名の横に並ぶこと");
  assert.equal(checks.lessDetailNextToBtns, true, "履修授業: 教授・教室名がボタンの右横に並ぶこと");
  assert.equal(checks.hasSearchBtn && checks.searchBtnText === "課題検索", true, "ダッシュボード主ボタンが「課題検索」になること");
  assert.ok(checks.searchBtnHeight >= 26 && checks.searchBtnHeight <= 36, `課題検索ボタンが他要素と統一された適正サイズであること (${checks.searchBtnHeight}px)`);
  assert.equal(checks.hasExtBadgeInDash, false, "ダッシュボード見出しのk-smappyon追加バッジが消えること");
  assert.equal(checks.qCardIsWarningNotDanger, true, "ダッシュボードのアンケートカードが赤(danger)ではなく落ち着いたwarningトーンになること");
  assert.equal(checks.dashBorderUniform, true, "ダッシュボード外枠の四辺・隅の枠色がすべて均一であること");
  assert.equal(checks.activeTabFourBorders, true, "ダッシュボード中のタブが上下左右すべて見切れず1px枠で描画されること");
  assert.equal(checks.hasMetrics, false, "学習ダッシュボードヘッダーの件数バッジは廃止済みであること");
  assert.equal(checks.shortcutMatchesNeutralBg, true, "重要タブに追加した掲示・クラスプロファイルボタンが青塗りにならず通常タブ色に統一されること");
  assert.equal(checks.cpBtnNewMatchesNormal, true, "履修授業のクラスプロファイルアイコン(.cpBtnNew含む)が青くならず統一されること");
  assert.equal(checks.lessonGridDisplay, "grid", "履修授業一覧(#portalLessonList)も横並びグリッドパネル化されること");
  assert.equal(checks.portalMainMarginLeft, "0px", "左パネル非表示+履修授業時(.portalMain)に左余白が残らないこと");
  assert.equal(checks.iconBtnCount, 6, "履修授業パネル内のシラバス・クラスプロファイルボタンがアイコン化されること");
  assert.equal(checks.iconSvgCount, 6);
  assert.notEqual(checks.jugyoBg, "rgb(255, 255, 255)", "月表示ダークモードで授業予定が白ベタ(#ffffff)にならないこと");
  assert.notEqual(checks.keijiBg, "rgb(204, 0, 0)", "月表示ダークモードで赤系イベントが原色強赤にならないこと");
  assert.ok(checks.badgeHeight >= 34, `日付横バッジの高さが日付文字サイズに合わせ拡大されること (${checks.badgeHeight}px)`);

  // 実ポータル構造(#mainWrapBottomPortal > [#portalSupport, #portalCont > .ui-tabs])で
  // 日表示・月表示の切り替え時にダッシュボード位置が #portalSupport と #portalCont の間で入れ替わらないこと
  await page.route("https://ksmapy.kokugakuin.ac.jp/__e2e__/portal-month-stable**", (route) => {
    return route.fulfill({
      status: 200,
      contentType: "text/html; charset=utf-8",
      body: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>Stable</title></head><body>
        <div id="mainWrapBottomPortal">
          <div id="portalSupport"><div class="ui-tabs"><ul class="ui-tabs-nav"><li class="ui-state-active"><a href="#t1">重要</a></li></ul><div id="t1"></div></div></div>
          <div id="portalCont">
            <div class="ui-tabs" id="funcForm:j_idt387">
              <div id="panel-day" style="display:block">日表示パネル</div>
              <div id="panel-month" style="display:none"><div id="cal" class="fc">月表示パネル</div></div>
            </div>
          </div>
        </div>
      </body></html>`
    });
  });
  await page.goto("https://ksmapy.kokugakuin.ac.jp/__e2e__/portal-month-stable");
  await page.waitForSelector("#unipa-learning-dashboard", { timeout: 10000 });
  const dayPosOk = await page.evaluate(() => {
    const sup = document.getElementById("portalSupport").getBoundingClientRect();
    const dash = document.getElementById("unipa-learning-dashboard").getBoundingClientRect();
    const tabs = document.getElementById("funcForm:j_idt387").getBoundingClientRect();
    return dash.top >= sup.bottom - 2 && dash.bottom <= tabs.top + 2;
  });
  await page.evaluate(() => {
    document.getElementById("panel-day").style.display = "none";
    document.getElementById("panel-month").style.display = "block";
  });
  await page.waitForTimeout(350);
  const monthPosOk = await page.evaluate(() => {
    const sup = document.getElementById("portalSupport").getBoundingClientRect();
    const dash = document.getElementById("unipa-learning-dashboard").getBoundingClientRect();
    const tabs = document.getElementById("funcForm:j_idt387").getBoundingClientRect();
    return dash.top >= sup.bottom - 2 && dash.bottom <= tabs.top + 2;
  });
  assert.equal(dayPosOk, true, "日表示時にダッシュボードが重要タブと予定エリアの間に配置されること");
  assert.equal(monthPosOk, true, "月表示へ切り替えてもダッシュボード位置が入れ替わらないこと");
});

test("クラスプロファイル＆授業資料一式: 無アニメ展開・左文字拡大・空曜日非表示・開始前非カウント・WebLearning非見出しモダン・一括DL左上・科目パネル123", async (t) => {
  const prevSettings = await storageGet("unipa.settings");
  const prevDeadlines = await storageGet("unipa.deadline.entries");
  const prevQ = await storageGet("unipa.questionnaire.entries");
  const prevSubmitted = await storageGet("submittedCache");
  t.after(async () => {
    await storageSet({ "unipa.settings": prevSettings || {} });
    if (prevDeadlines !== undefined) await storageSet({ "unipa.deadline.entries": prevDeadlines });
    else await storageRemove("unipa.deadline.entries");
    if (prevQ !== undefined) await storageSet({ "unipa.questionnaire.entries": prevQ });
    else await storageRemove("unipa.questionnaire.entries");
    if (prevSubmitted !== undefined) await storageSet({ submittedCache: prevSubmitted });
    else await storageRemove("submittedCache");
  });

  await storageSet({
    "unipa.settings": {
      ...(prevSettings || {}),
      modernUiEnabled: true,
      themeMode: "light",
      classProfileAutoExpandEnabled: true,
      classProfileSidebarFontSize: 19,
      profileCountBadgeEnabled: true,
      materialBulkDownloadEnabled: true
    },
    "unipa.deadline.entries": [
      { id: "cp-upcoming-1", type: "課題", title: "未来の質問課題", lessonName: "国際政治B", date: "2099/12/30 23:59", startDate: "2099/11/23 12:50", status: "upcoming", statusText: "受付開始前", source: "profile" },
      { id: "cp-active-1", type: "課題", title: "現代政治課題1", lessonName: "現代政治論", date: "2099/12/20 23:59", status: "unsubmitted", source: "profile" }
    ],
    "unipa.questionnaire.entries": [],
    submittedCache: {}
  });

  const page = await context.newPage();
  t.after(async () => { await page.close().catch(() => {}); });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.route("https://ksmapy.kokugakuin.ac.jp/__e2e__/profile-v2-suite**", (route) => {
    return route.fulfill({
      status: 200,
      contentType: "text/html; charset=utf-8",
      body: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>クラスプロファイル</title>
        <style>#funcLeftContent{float:left;width:26%}#funcContent{margin-left:27%}</style>
      </head><body>
        <div id="mainWrapBottom">
          <div id="funcLeftContent">
            <div class="openshutArea"><span>2026年度 後期</span></div>
            <div class="ui-accordion">
              <h3 class="ui-accordion-header ui-state-default" aria-expanded="false"><a>月曜日</a></h3>
              <div class="ui-accordion-content ui-helper-hidden" aria-hidden="true" style="display: none;">
                <ul><li><a class="cpLink" href="#">憲法総論 【月曜1限】</a></li></ul>
              </div>
            </div>
            <div class="ui-panel yobiContArea" id="yobi-mon">
              <div class="ui-panel-titlebar"><span class="ui-panel-title">月曜日パネル</span><a class="ui-panel-titlebar-icon"><span class="ui-icon ui-icon-plusthick"></span></a></div>
              <div class="ui-panel-content" style="display:none">
                <div class="classJigen">3限</div>
                <div class="classList">
                  <div class="ui-outputpanel newInfo" id="row-intl">
                    <a class="ctrl-globalFixed" href="#">国際政治B</a> (1511)
                    <button type="button" class="ui-button ui-button-icon-only rightBtnMargin"><span>本</span></button>
                  </div>
                </div>
              </div>
            </div>
            <div class="ui-panel yobiContArea" id="yobi-tue">
              <div class="ui-panel-titlebar"><span class="ui-panel-title">火曜日</span><a class="ui-panel-titlebar-icon"><span class="ui-icon ui-icon-plusthick"></span></a></div>
              <div class="ui-panel-content" style="display:none">
                <div class="classJigen">2限</div>
                <div class="classList">
                  <div class="ui-outputpanel" id="row-modern-pol">
                    <a class="ctrl-globalFixed" href="#">現代政治論</a> (2200)
                    <button type="button" class="ui-button ui-button-icon-only rightBtnMargin"><span>本</span></button>
                  </div>
                </div>
              </div>
            </div>
            <div class="ui-panel yobiContArea" id="yobi-vod">
              <div class="ui-panel-titlebar"><span class="ui-panel-title">オンデマンド</span><a class="ui-panel-titlebar-icon"><span class="ui-icon ui-icon-plusthick"></span></a></div>
              <div class="ui-panel-content" style="display:none">
                <div class="ui-outputpanel" id="row-vod-thu">
                  <a class="ctrl-globalFixed" href="#">芸術学B【木曜日オンデマンド型授業】</a> (4353)
                </div>
                <div class="ui-outputpanel" id="row-vod-mon">
                  <a class="ctrl-globalFixed" href="#">ワークルール【月曜日オンデマンド型授業】</a> (1835)
                </div>
              </div>
            </div>
            <div class="ui-panel yobiContArea" id="yobi-empty">
              <div class="ui-panel-titlebar"><span class="ui-panel-title">日曜日</span></div>
              <div class="ui-panel-content" style="display:none"></div>
            </div>
          </div>
          <div id="funcContent">
            <div class="cpTopArea"><span class="cpTgtName">憲法総論</span></div>
            <div class="textWeblearning"><span>Web Learning</span></div>
            <div class="cpFuncPanelArea">
              <div class="jgMenuArea">
                <a class="cpFuncPanel" href="#"><span class="inlineBlock">課題提出</span><br><span class="inlineBlock menuEng">Submission of assignment</span><span class="cpBtnNew">NEW</span><span class="remainCount remainCountJp remainCountOn">残り1／1件</span></a>
                <a class="cpFuncPanel" href="#"><span class="inlineBlock">テスト</span><br><span class="inlineBlock menuEng">Test</span></a>
                <a class="cpFuncPanel" id="cp-course-learn" href="#"><span class="inlineBlock">コース学習</span><br><span class="inlineBlock menuEng">Course</span></a>
              </div>
              <div class="otherMenuArea">
                <a class="cpFuncPanel" href="#"><span class="inlineBlock">アンケート回答</span><br><span class="inlineBlock menuEng">Questionnaire</span></a>
              </div>
            </div>
            <div id="funcForm:jgdocList" class="ui-datatable ui-widget">
              <div class="ui-paginator ui-paginator-top"><span class="ui-paginator-current">1 / 1</span></div>
              <div class="ui-datatable-tablewrapper">
                <table>
                  <thead><tr><th>授業資料グループ</th><th>授業資料名</th></tr></thead>
                  <tbody><tr><td>第1部</td><td class="colSizeTitle"><a href="#">講義スライド01</a></td></tr></tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      </body></html>`
    });
  });

  await page.goto("https://ksmapy.kokugakuin.ac.jp/__e2e__/profile-v2-suite");
  await page.waitForSelector("a.cpFuncPanel[data-unipa-wl-done='1']", { timeout: 10000 });
  await page.waitForSelector(".ui-paginator-top .unipa-material-bulk-left button.unipa-material-bulk-btn", { timeout: 10000 });
  await page.waitForSelector("#yobi-empty.unipa-user-hidden", { state: "attached", timeout: 10000 });
  await page.waitForSelector("#row-modern-pol[data-unipa-cp-pending='assignment']", { timeout: 10000 });

  const checks = await page.evaluate(() => {
    const accHeader = document.querySelector("#funcLeftContent .ui-accordion-header");
    const accContent = document.querySelector("#funcLeftContent .ui-accordion-content");
    const leftLink = document.querySelector("#funcLeftContent .ui-accordion-content a.cpLink");
    const yobiMonContent = document.querySelector("#yobi-mon .ui-panel-content");
    const yobiEmpty = document.getElementById("yobi-empty");
    const wlTitle = document.querySelector(".textWeblearning");
    const wlCards = Array.from(document.querySelectorAll("a.cpFuncPanel"));
    const engNodes = document.querySelectorAll("a.cpFuncPanel .menuEng");
    const pagTop = document.querySelector(".ui-paginator-top");
    const firstChildIsBulk = Boolean(pagTop?.firstElementChild?.classList?.contains("unipa-material-bulk-left"));
    const otherMenu = document.querySelector(".otherMenuArea");
    const rcEl = document.querySelector("a.cpFuncPanel[data-unipa-wl-done='1'] .remainCount");
    const rcIcon = rcEl?.closest("a.cpFuncPanel")?.querySelector(".unipa-weblearning-icon");
    const rcRect = rcEl?.getBoundingClientRect();
    const rcIconRect = rcIcon?.getBoundingClientRect();
    const remainOverlapIcon = rcRect && rcIconRect
      ? !(rcRect.right <= rcIconRect.left || rcRect.left >= rcIconRect.right || rcRect.bottom <= rcIconRect.top || rcRect.top >= rcIconRect.bottom)
      : true;
    const countFlag = document.querySelector("#yobi-mon .unipa-count-flag");
    const jigenRect = document.querySelector("#yobi-mon .classJigen")?.getBoundingClientRect();
    const intlRow = document.getElementById("row-intl");
    const intlRect = intlRow?.getBoundingClientRect();
    const monClearText = intlRow?.querySelector(".unipa-clear-flag")?.textContent?.trim() || "";
    const vodMonPill = document.querySelector("#row-vod-mon .unipa-cp-vod-pill")?.dataset?.unipaVodLabel || "";
    const vodMonRawText = document.querySelector("#row-vod-mon a.ctrl-globalFixed")?.textContent || "";
    const vodThuOrder = Number(getComputedStyle(document.getElementById("row-vod-thu")).order || 0);
    const vodMonOrder = Number(getComputedStyle(document.getElementById("row-vod-mon")).order || 0);
    const leftWidth = Math.round(document.getElementById("funcLeftContent")?.getBoundingClientRect().width || 0);
    const contentRect = document.getElementById("funcContent")?.getBoundingClientRect();
    const leftRect = document.getElementById("funcLeftContent")?.getBoundingClientRect();
    const hasPendingToolbar = Boolean(document.getElementById("unipa-cp-sidebar-toolbar"));
    const intlMetaCode = intlRow?.querySelector(".unipa-cp-row-meta .unipa-cp-course-code")?.textContent?.trim() || "";
    const intlBtnRight = Math.round(document.querySelector("#row-intl .unipa-cp-row-meta button")?.getBoundingClientRect().right || 0);
    const modernPolBtnRight = Math.round(document.querySelector("#row-modern-pol .unipa-cp-row-meta button")?.getBoundingClientRect().right || 0);
    const monBorderTopWidth = getComputedStyle(document.getElementById("yobi-mon")).borderTopWidth;
    const courseLearnIconHasCap = Boolean(document.querySelector("#cp-course-learn svg path[d*='10l10-5']"));

    return {
      accExpandedAttr: accHeader?.getAttribute("aria-expanded"),
      accContentDisplay: accContent ? getComputedStyle(accContent).display : "",
      accTransitionDuration: accContent ? getComputedStyle(accContent).transitionDuration : "",
      yobiMonDisplay: yobiMonContent ? getComputedStyle(yobiMonContent).display : "",
      yobiEmptyDisplay: yobiEmpty ? getComputedStyle(yobiEmpty).display : "",
      wlTitleDisplay: wlTitle ? getComputedStyle(wlTitle).display : "",
      hasCountFlagOnPreOpenOnlyCourse: Boolean(countFlag),
      monClearText,
      vodMonPill,
      vodRawTextPreserved: vodMonRawText.includes("【月曜日オンデマンド型授業】"),
      vodMonBeforeThuByOrder: vodMonOrder > 0 && vodMonOrder < vodThuOrder,
      jigenNextToRow: Boolean(jigenRect && intlRect && intlRect.left >= jigenRect.right - 2),
      leftWidth,
      leftNotOverlappingContent: Boolean(leftRect && contentRect && leftRect.right <= contentRect.left + 1),
      hasPendingToolbar,
      intlMetaCode,
      metaAlignedWithAndWithoutNew: intlBtnRight > 0 && Math.abs(intlBtnRight - modernPolBtnRight) <= 1,
      monBorderTopWidth,
      courseLearnIconHasCap,
      modernPolPending: document.getElementById("row-modern-pol")?.dataset?.unipaCpPending || "",
      leftVarFontSize: document.documentElement.style.getPropertyValue("--unipa-cp-sidebar-font-size"),
      leftLinkFontSize: leftLink ? getComputedStyle(leftLink).fontSize : "",
      wlDoneCount: wlCards.filter((c) => c.dataset.unipaWlDone === "1").length,
      wlSvgCount: document.querySelectorAll("a.cpFuncPanel .unipa-weblearning-icon svg").length,
      otherGridDisplay: otherMenu ? getComputedStyle(otherMenu).display : "",
      remainOverlapIcon,
      engCount: engNodes.length,
      wlTexts: wlCards.map((c) => (c.textContent || "").replace(/\s+/g, " ").trim()),
      firstChildIsBulk
    };
  });

  assert.equal(checks.accExpandedAttr, "true", "左アコーディオンが自動展開されること");
  assert.notEqual(checks.accContentDisplay, "none", "左アコーディオン中身が表示されること");
  assert.equal(checks.accTransitionDuration, "0s", "アコーディオン展開でアニメーションが流れないこと");
  assert.notEqual(checks.yobiMonDisplay, "none", "履修科目がある曜日パネルが展開されること");
  assert.equal(checks.yobiEmptyDisplay, "none", "履修科目が無い曜日パネルは非表示になること");
  assert.equal(checks.wlTitleDisplay, "none", "Web Learning見出し文字が非表示になること");
  assert.equal(checks.hasCountFlagOnPreOpenOnlyCourse, false, "提出開始前課題のみ持つ科目の左バッジをカウントしないこと");
  assert.equal(checks.monClearText, "0", "クリア科目バッジが半角の控えめピル「0」になること");
  assert.equal(checks.vodMonPill, "月VOD", "オンデマンド末尾が短縮ピル「月VOD」になること");
  assert.equal(checks.vodRawTextPreserved, true, "オンデマンド短縮後もリンク内部textContentは破壊されないこと");
  assert.equal(checks.vodMonBeforeThuByOrder, true, "オンデマンド一覧が月→木の曜日順CSS orderで整列すること");
  assert.equal(checks.jigenNextToRow, true, "時限(3限)と科目行が横並び2カラム統合されること");
  assert.ok(checks.leftWidth >= 330 && checks.leftNotOverlappingContent, `左ペイン幅(${checks.leftWidth}px)が適度に拡張され右領域と重ならないこと`);
  assert.equal(checks.hasPendingToolbar, false, "廃止済みの「要対応のみ」フィルタバーが生成されないこと");
  assert.equal(checks.intlMetaCode, "(1511)", "科目番号が右メタ領域へ整理されること");
  assert.equal(checks.metaAlignedWithAndWithoutNew, true, "NEW表示の有無にかかわらずシラバス本アイコン列の右端位置が揃うこと");
  assert.equal(checks.monBorderTopWidth, "1px", "曜日パネルの上辺ラインが統一1pxになること");
  assert.equal(checks.courseLearnIconHasCap, true, "コース学習アイコンが角帽アイコンへ変更されること");
  assert.equal(checks.modernPolPending, "assignment", "未提出課題あり科目に課題強調状態が付与されること");
  assert.equal(checks.leftVarFontSize, "19px", "設定値に応じた左アコーディオン文字サイズ変数が適用されること");
  assert.equal(checks.leftLinkFontSize, "19px", "左アコーディオン内の文字サイズが設定通りに大きくなること");
  assert.equal(checks.wlDoneCount, 4, "Web Learningボタン(.jgMenuArea/.otherMenuArea両方)がモダンカード化されること");
  assert.equal(checks.wlSvgCount, 4, "モダンSVGアイコンが生成されること");
  assert.equal(checks.otherGridDisplay, "grid", "下段 .otherMenuArea も横並びグリッド表示になること");
  assert.equal(checks.remainOverlapIcon, false, "残り件数バッジ(.remainCount)がSVGアイコン中央に重ならないこと");
  assert.equal(checks.engCount, 0, "Web Learningボタンの英語表記(.menuEng)が削除されること");
  assert.ok(checks.wlTexts[0]?.includes("課題提出") && !checks.wlTexts[0]?.includes("Submission"), "英語文字列が完全に除去されていること");
  assert.equal(checks.firstChildIsBulk, true, "資料の一括DLボタンがページネータ(.ui-paginator-top)の左端に配置されること");

  // 2.5 「コース学習」非表示設定 OFF がモダンカード上でも確実に機能すること
  await storageSet({
    "unipa.settings": {
      ...(prevSettings || {}),
      modernUiEnabled: true,
      classProfileAutoExpandEnabled: true,
      showCourseLearningButton: false
    }
  });
  await page.waitForFunction(() => getComputedStyle(document.getElementById("cp-course-learn")).display === "none", null, { timeout: 5000 });
  await storageSet({
    "unipa.settings": {
      ...(prevSettings || {}),
      themeMode: "light",
      classProfileAutoExpandEnabled: true,
      classProfileSidebarFontSize: 19,
      profileCountBadgeEnabled: true,
      materialBulkDownloadEnabled: true
    }
  });
  await page.waitForFunction(() => getComputedStyle(document.getElementById("cp-course-learn")).display !== "none", null, { timeout: 5000 });
});

test("サービス停止時UI改善: 公式グリッド(課題内容・添付情報・文字数カウント)・エラー時復帰ボタン", async (t) => {
  const prevSettings = await storageGet("unipa.settings");
  const prevDeadlines = await storageGet("unipa.deadline.entries");
  const prevDetails = await storageGet("unipa.assignment.details");
  const prevSubmitted = await storageGet("submittedCache");
  const prevQueue = await storageGet("unipa.outage.queue");
  t.after(async () => {
    await storageSet({ "unipa.settings": prevSettings || {} });
    if (prevDeadlines !== undefined) await storageSet({ "unipa.deadline.entries": prevDeadlines });
    else await storageRemove("unipa.deadline.entries");
    if (prevDetails !== undefined) await storageSet({ "unipa.assignment.details": prevDetails });
    else await storageRemove("unipa.assignment.details");
    if (prevSubmitted !== undefined) await storageSet({ submittedCache: prevSubmitted });
    else await storageRemove("submittedCache");
    if (prevQueue !== undefined) await storageSet({ "unipa.outage.queue": prevQueue });
    else await storageRemove("unipa.outage.queue");
  });

  await storageSet({
    "unipa.settings": {
      ...(prevSettings || {}),
      modernUiEnabled: true,
      outageAutoSubmitEnabled: true
    },
    "unipa.deadline.entries": [
      { id: "outage-k1", type: "課題", title: "停止時テスト課題", lessonName: "国際政治B", date: "2099/12/20 23:59", status: "unsubmitted" }
    ],
    "unipa.assignment.details": {
      "assignment:abc": {
        id: "assignment:abc",
        type: "課題",
        title: "停止時テスト課題",
        group: "レポート",
        lessonName: "国際政治B",
        date: "2099/12/20 23:59",
        detail: "添付PDFの第2章を要約してください。",
        method: "ウェブ提出 最小入力文字数：10文字 最大入力文字数：200文字",
        minChars: 10,
        maxChars: 200,
        hasAttachment: true,
        attachmentNames: ["kadai_ref.pdf"]
      }
    },
    submittedCache: {},
    "unipa.outage.queue": []
  });

  const page = await context.newPage();
  await page.addInitScript(() => {
    try {
      if (!sessionStorage.getItem("__e2e_collapse_test_ready")) {
        sessionStorage.setItem("__e2e_collapse_test_ready", "1");
        localStorage.removeItem("unipa.lesson.day.collapsed");
        localStorage.removeItem("unipa.material.dl.history");
      }
    } catch (_e) {}
  });
  t.after(async () => { try { await page.close(); } catch (_e) {} });
  t.after(async () => {
    await page.evaluate(() => {
      try {
        sessionStorage.removeItem("__e2e_collapse_test_ready");
        localStorage.removeItem("unipa.lesson.day.collapsed");
        localStorage.removeItem("unipa.material.dl.history");
      } catch (_e) {}
    }).catch(() => {});
  });
  await page.route("https://ksmapy.kokugakuin.ac.jp/__e2e__/outage-maint**", (route) => route.fulfill({
    status: 200,
    contentType: "text/html; charset=utf-8",
    body: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>システム停止中</title></head><body><p>毎日2:00〜5:00はサービス停止中です。</p></body></html>`
  }));
  await page.route("https://ksmapy.kokugakuin.ac.jp/__e2e__/outage-deadend**", (route) => route.fulfill({
    status: 200,
    contentType: "text/html; charset=utf-8",
    body: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>Error Page</title></head><body><p>別の画面で操作されたため無効です。この画面を閉じてください。</p></body></html>`
  }));

  await page.goto("https://ksmapy.kokugakuin.ac.jp/__e2e__/outage-maint");
  await page.waitForSelector("#unipa-maintenance-draft-panel .unipa-outage-grid", { timeout: 10000 });

  const area = page.locator("#unipa-maintenance-draft-panel textarea.unipa-outage-area").first();
  await area.fill("テスト");
  const warnCount = await page.evaluate(() => ({
    gridText: document.querySelector("#unipa-maintenance-draft-panel .unipa-outage-grid")?.textContent || "",
    countText: document.querySelector("#unipa-maintenance-draft-panel .unipa-outage-charcount")?.textContent || "",
    hasWarn: document.querySelector("#unipa-maintenance-draft-panel .unipa-outage-charcount")?.classList.contains("is-warning")
  }));
  assert.ok(warnCount.gridText.includes("添付PDFの第2章を要約してください。"), "事前取得した課題内容が表示されること");
  assert.ok(warnCount.gridText.includes("kadai_ref.pdf"), "事前取得した添付ファイル名が表示されること");
  assert.ok(warnCount.countText.includes("入力：3文字"), "文字数がカウント表示されること");
  assert.equal(warnCount.hasWarn, true, "最小文字数未満時に warning クラスが付くこと");

  await area.fill("これは十文字以上の十分な課題下書き本文です。");
  const okCount = await page.evaluate(() => ({
    countText: document.querySelector("#unipa-maintenance-draft-panel .unipa-outage-charcount")?.textContent || "",
    hasOk: document.querySelector("#unipa-maintenance-draft-panel .unipa-outage-charcount")?.classList.contains("is-ok")
  }));
  assert.equal(okCount.hasOk, true, "最小文字数以上で is-ok クラスが付くこと");
  assert.ok(okCount.countText.includes("%"), "最大文字数に対する割合が表示されること");

  await page.goto("https://ksmapy.kokugakuin.ac.jp/__e2e__/outage-deadend");
  await page.waitForSelector("#unipa-maintenance-draft-panel .unipa-outage-recover-btn", { timeout: 10000 });
  const recoverLabel = await page.locator("#unipa-maintenance-draft-panel .unipa-outage-recover-btn").textContent();
  assert.equal(recoverLabel?.trim(), "ポータルTOPへ戻る");
});

test("全改善機能統合: インラインボタン・緊急フィルタ・コピー・色切替/優先非表示・消去・折りたたみ記憶・DL履歴・更新ハイライト・ページネータ・popup容量", async (t) => {
  const prevSettings = await storageGet("unipa.settings");
  const prevDeadlines = await storageGet("unipa.deadline.entries");
  t.after(async () => {
    await storageSet({ "unipa.settings": prevSettings || {} });
    if (prevDeadlines !== undefined) await storageSet({ "unipa.deadline.entries": prevDeadlines });
    else await storageRemove("unipa.deadline.entries");
  });

  const soonIso = new Date(Date.now() + 6 * 3600000);
  const pad = (n) => String(n).padStart(2, "0");
  const soonStr = `${soonIso.getFullYear()}/${pad(soonIso.getMonth() + 1)}/${pad(soonIso.getDate())} ${pad(soonIso.getHours())}:59`;

  await storageSet({
    "unipa.settings": {
      ...(prevSettings || {}),
      modernUiEnabled: true,
      themeMode: "dark",
      dashboardEnabled: true,
      dashboardShowTasks: true,
      courseColorCodingEnabled: true,
      portalLessonBoxEnabled: true,
      portalLessonColumns: 3,
      materialBulkDownloadEnabled: true
    },
    "unipa.deadline.entries": [
      { id: "urg-1", type: "課題", title: "今日の緊急レポート", lessonName: "日本文学史", date: soonStr, status: "unsubmitted" },
      { id: "later-1", type: "課題", title: "先の長期レポート", lessonName: "国際政治B", date: "2099/12/25 23:59", status: "unsubmitted" },
      { id: "portal-gone-1", type: "課題", title: "提出後に消えるべき課題", lessonName: "国際政治B", date: "2099/11/19 23:59", status: "unsubmitted", sourceRoute: "portal" }
    ]
  });

  const page = await context.newPage();
  await page.addInitScript(() => {
    try {
      if (!sessionStorage.getItem("__e2e_collapse_test_ready")) {
        sessionStorage.setItem("__e2e_collapse_test_ready", "1");
        localStorage.removeItem("unipa.lesson.day.collapsed");
        localStorage.removeItem("unipa.material.dl.history");
      }
    } catch (_e) {}
  });
  t.after(async () => { try { await page.close(); } catch (_e) {} });
  t.after(async () => {
    await page.evaluate(() => {
      try {
        sessionStorage.removeItem("__e2e_collapse_test_ready");
        localStorage.removeItem("unipa.lesson.day.collapsed");
        localStorage.removeItem("unipa.material.dl.history");
      } catch (_e) {}
    }).catch(() => {});
  });
  await page.route("https://ksmapy.kokugakuin.ac.jp/__e2e__/all-improvements**", (route) => route.fulfill({
    status: 200,
    contentType: "text/html; charset=utf-8",
    body: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>K-SMAPYII</title></head><body>
      <div id="portalDate"><p><span class="dateDisp">2026/11/18</span></p></div>
      <div id="portalSupport"><div class="ui-tabs"><ul class="ui-tabs-nav"><li class="ui-tabs-selected ui-state-active"><a href="#t1">重要</a></li></ul><div class="ui-tabs-panels"><div id="t1"><ul class="ui-datalist-data"></ul></div></div></div></div>
      <div id="portalCont"><div class="ui-tabs"><ul class="ui-tabs-nav"><li class="ui-tabs-selected ui-state-active"><a href="#p-lesson">履修授業</a></li></ul>
        <div class="ui-tabs-panels"><div id="p-lesson"><div id="portalLessonList"><ul class="ui-datalist-data">
          <li class="ui-datalist-item"><div class="lessonArea"><div class="lessonHead">月1</div><div class="lessonMain"><div class="lessonTitle">日本文学史</div><div class="lessonBtnArea"></div></div></div></li>
        </ul></div></div></div>
      </div></div>
      <div id="funcContent"><div class="ui-datatable"><div class="ui-paginator ui-paginator-top"><span class="ui-paginator-current">8件 (1/1)</span></div><table><thead><tr><th>授業資料グループ</th><th>授業資料名</th></tr></thead><tbody><tr><td>配布資料</td><td class="colSizeTitle"><a href="#">第1回講義資料</a></td></tr></tbody></table></div></div>
    </body></html>`
  }));

  await page.goto("https://ksmapy.kokugakuin.ac.jp/__e2e__/all-improvements");
  await page.waitForSelector("#unipa-learning-dashboard .unipa-accordion-inline-action", { timeout: 10000 });
  await page.waitForSelector(".unipa-lesson-copy-btn", { timeout: 10000 });

  const checks = await page.evaluate(() => {
    const inlineBtn = document.querySelector("#unipa-learning-dashboard .unipa-accordion-summary .unipa-accordion-inline-action");
    const urgentCard = document.querySelector('#unipa-learning-dashboard .unipa-task-card[data-deadline-id="urg-1"]');
    const goneCard = document.querySelector('#unipa-learning-dashboard .unipa-task-card[data-deadline-id="portal-gone-1"]');
    const pagCur = document.querySelector(".ui-paginator-current");
    return {
      hasInlineAction: Boolean(inlineBtn),
      noUrgentStyleAndBadge: !urgentCard?.classList.contains("is-urgent") && !urgentCard?.textContent?.includes("優先"),
      portalGoneRemoved: !goneCard,
      hasCopyBtn: Boolean(document.querySelector(".unipa-lesson-copy-btn")),
      noColorBtn: !document.querySelector(".unipa-lesson-color-btn"),
      pagColorNotDark: pagCur ? getComputedStyle(pagCur).color !== "rgb(0, 0, 0)" : false
    };
  });
  assert.equal(checks.hasInlineAction, true, "アコーディオン見出し行内にアクションボタンが配置されること");
  assert.equal(checks.noUrgentStyleAndBadge, true, "優先バッジと緊急赤枠が付かないこと");
  assert.equal(checks.portalGoneRemoved, true, "公式ポータルから消えた過去ポータル課題が復活しないこと");
  assert.equal(checks.hasCopyBtn, true, "授業情報コピーボタンが付くこと");
  assert.equal(checks.noColorBtn, true, "色の切り替えボタンが表示されないこと");
  assert.equal(checks.pagColorNotDark, true, "ダーク時のページネータ件数表記が黒沈みしないこと");

  // 課題タブの「今日・明日のみ」フィルタ
  await page.locator("#unipa-tab-tasks").click();
  await page.waitForSelector("#unipa-learning-dashboard .unipa-filter-button", { timeout: 5000 });
  await page.locator("#unipa-learning-dashboard .unipa-filter-button").click();
  const filteredTitles = await page.evaluate(() =>
    Array.from(document.querySelectorAll("#unipa-learning-dashboard .unipa-task-card__title")).map((n) => n.textContent.trim())
  );
  assert.deepEqual(filteredTitles, ["今日の緊急レポート"], "今日・明日のみフィルタで48時間以内の課題だけ表示されること");

  // 一括DLダイアログの全選択・未DL・全解除
  await page.waitForSelector("[data-unipa-material-bulk='true']", { timeout: 5000 });
  await page.locator("[data-unipa-material-bulk='true']").click();
  await page.waitForSelector("#unipa-material-group-dialog .unipa-material-group-dialog__tools button", { timeout: 5000 });
  const toolLabels = await page.evaluate(() =>
    Array.from(document.querySelectorAll("#unipa-material-group-dialog .unipa-material-group-dialog__tools button")).map((b) => b.textContent.trim())
  );
  assert.deepEqual(toolLabels, ["すべて選択", "未DLのみ選択", "すべて解除"]);
  await page.locator("#unipa-material-group-dialog .unipa-material-group-dialog__tools button").nth(2).click();
  const allUnchecked = await page.evaluate(() =>
    Array.from(document.querySelectorAll("#unipa-material-group-dialog input[type='checkbox']")).every((c) => !c.checked)
  );
  assert.equal(allUnchecked, true, "すべて解除で全チェックが外れること");
  await page.locator("#unipa-material-group-dialog .unipa-material-group-dialog__actions button").first().click();

  // ポップアップでのストレージ使用容量表示
  const popupPage = await context.newPage();
  t.after(async () => { try { await popupPage.close(); } catch (_e) {} });
  await popupPage.goto(`chrome-extension://${extensionId}/src/popup/popup.html`);
  await popupPage.waitForFunction(() => /KB/.test(document.getElementById("storageUsageNote")?.textContent || ""), null, { timeout: 5000 });
  const usageText = await popupPage.locator("#storageUsageNote").textContent();
  assert.match(usageText || "", /使用容量:.*KB/);
  await popupPage.close();
  await page.bringToFront();

  // 曜日折りたたみ記憶・リロード後復元と、更新案内の主な変更点ハイライト表示
  await page.evaluate(() => { try { localStorage.removeItem("unipa.lesson.day.collapsed"); } catch (_e) {} });
  const monHeader = page.locator("#portalLessonList .unipa-lesson-weekday-header").first();
  assert.equal(await monHeader.count() >= 1, true, "履修授業の曜日見出しが存在すること");
  await monHeader.click();
  await page.waitForFunction(() => (localStorage.getItem("unipa.lesson.day.collapsed") || "").includes("月"), null, { timeout: 5000 });
  const prevNotice = await storageGet("ksmappyon.update.notice");
  t.after(async () => {
    if (prevNotice !== undefined) await storageSet({ "ksmappyon.update.notice": prevNotice });
    else await storageRemove("ksmappyon.update.notice");
  });
  await storageSet({ "ksmappyon.update.notice": { version: "0.0.1", dismissedAt: "2026-01-01T00:00:00.000Z" } });
  await page.reload();
  await page.waitForSelector("#unipa-update-notice .unipa-update-notice__highlights li", { timeout: 10000 });
  await page.waitForSelector("#portalLessonList .unipa-lesson-weekday-header.is-collapsed", { timeout: 10000 });
  const reloadChecks = await page.evaluate(() => ({
    highlightCount: document.querySelectorAll("#unipa-update-notice .unipa-update-notice__highlights li").length,
    collapsedRestored: getComputedStyle(document.querySelector("#portalLessonList li.ui-datalist-item:not(.unipa-lesson-weekday-header)")).display === "none"
  }));
  assert.ok(reloadChecks.highlightCount >= 3, "更新案内モーダルに変更点ハイライト項目が表示されること");
  assert.equal(reloadChecks.collapsedRestored, true, "リロード後も曜日グループ折りたたみ状態が維持されること");
  await page.locator("#unipa-update-notice .unipa-update-notice__button--ghost").click();
});

test("アンケート二重枠・上辺欠け解消＆フラットUI一本化(アイコン化・WebLearning整形・直行タブ装飾・ダーク影削除・角丸なし)", async (t) => {
  const prevSettings = await storageGet("unipa.settings");
  const prevQ = await storageGet("unipa.questionnaire.entries");
  t.after(async () => {
    await storageSet({ "unipa.settings": prevSettings || {} });
    if (prevQ !== undefined) await storageSet({ "unipa.questionnaire.entries": prevQ });
    else await storageRemove("unipa.questionnaire.entries");
  });

  await storageSet({
    "unipa.settings": {
      ...(prevSettings || {}),
      themeMode: "light",
      dashboardEnabled: true,
      portalLessonBoxEnabled: true,
      portalLessonButtonIconsEnabled: true
    },
    "unipa.questionnaire.entries": {
      entries: [
        {
          id: "e2e-q-prof",
          type: "アンケート",
          title: "第7回授業 リアクションペーパー",
          lessonName: "国際政治B",
          date: "2099/11/23(月) 17:00",
          status: "unanswered",
          sourceRoute: "profile"
        }
      ],
      fetchedAt: new Date().toISOString()
    }
  });

  const page = await context.newPage();
  t.after(async () => { await page.close().catch(() => {}); });

  await page.route("https://ksmapy.kokugakuin.ac.jp/__e2e__/ui-parity-portal**", (route) => route.fulfill({
    status: 200,
    contentType: "text/html; charset=utf-8",
    body: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>K-SMAPY parity portal</title>
      <style>
        .infoIcon { background-image: url("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII="); }
        #portalLessonList .lessonKeijiArea a { color: #003399; }
        #portalLessonList .lessonKeijiArea .textDate, #portalLessonList .lessonDetail { color: #555555; }
      </style></head><body>
      <div id="portalSupport"><div class="ui-tabs"><ul class="ui-tabs-nav">
        <li class="ui-tabs-selected ui-state-active"><a href="#t1">重要</a></li>
      </ul><div class="ui-tabs-panels"><div id="t1"><ul class="ui-datalist-data"></ul></div></div></div></div>
      <div class="portalSubDetail">
        <div class="infoBtn"><span class="infoIcon infoKeiji"></span><a>掲示</a></div>
      </div>
      <div id="portalLessonList">
        <ul class="ui-datalist-data">
          <li class="ui-datalist-item"><div class="lessonArea"><div class="ui-panel-content"><div class="lessonMain">
            <div class="lessonTitle">国際政治B</div>
            <div class="lessonDetail"><p>濱村 仁</p></div>
            <div class="lessonBtnArea">
              <button type="button" class="ui-button"><span class="ui-button-text">シラバス照会</span></button>
              <button type="button" class="ui-button"><span class="ui-button-text">クラスプロファイル</span></button>
            </div>
            <div class="lessonKeijiArea"><div class="ui-panel-content"><p>
              <span class="signPortal signPortalKeiji">掲示</span>
              <span class="textDate">2099/11/09</span>
              <a class="textTitle" href="#l1">課題連絡</a>
            </p></div></div>
          </div></div></div></li>
        </ul>
      </div>
      <div id="mainWrapBottomPortal"></div>
    </body></html>`
  }));

  await page.route("https://ksmapy.kokugakuin.ac.jp/__e2e__/ui-parity-cp**", (route) => route.fulfill({
    status: 200,
    contentType: "text/html; charset=utf-8",
    body: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>K-SMAPY parity cp</title>
      <style>
        .jgMenuArea { border: 2px solid #2b6cb0; background: #e8f1fa; }
        .textWeblearning { display: block; }
      </style></head><body>
      <div id="funcLeftContent"><div class="yobiContArea"><div class="ui-panel-content"><ul><li><a href="#">国際政治B</a></li></ul></div></div></div>
      <div id="funcContent">
        <h2 class="textWeblearning">Web Learning</h2>
        <div class="jgMenuArea">
          <a class="cpFuncPanel" href="#"><span>課題提出</span><br><span class="menuEng">Submission</span></a>
        </div>
      </div>
    </body></html>`
  }));

  // 1) ライト: アンケート二重枠なし・上辺1px枠・角丸0px
  await page.goto("https://ksmapy.kokugakuin.ac.jp/__e2e__/ui-parity-portal");
  await page.waitForSelector("#unipa-tab-questionnaires", { timeout: 10000 });
  await page.locator("#unipa-tab-questionnaires").click();
  await page.waitForSelector("#unipa-learning-dashboard .unipa-filter-controls", { timeout: 5000 });

  const portalChecks = await page.evaluate(() => {
    const metrics = document.querySelector("#unipa-learning-dashboard .unipa-metrics");
    const filters = document.querySelector("#unipa-learning-dashboard .unipa-filter-controls");
    const coloredCard = document.querySelector("#unipa-learning-dashboard .unipa-row-card.unipa-course-colored");
    const filtersCs = filters ? getComputedStyle(filters) : null;
    const beforeCs = coloredCard ? getComputedStyle(coloredCard, "::before") : null;
    const cardCs = coloredCard ? getComputedStyle(coloredCard) : null;
    return {
      hasMetrics: Boolean(metrics),
      filtersBorder: filtersCs?.borderTopWidth,
      filtersBg: filtersCs?.backgroundColor,
      filtersPad: filtersCs?.paddingTop,
      cardBorderTop: cardCs?.borderTopWidth,
      cardRadius: cardCs?.borderRadius,
      stripeWidth: beforeCs?.width,
      stripeTop: beforeCs?.top,
      stripeLeft: beforeCs?.left
    };
  });
  assert.equal(portalChecks.hasMetrics, false, "ヘッダー件数バッジが廃止されていること");
  assert.equal(portalChecks.filtersBorder, "0px", "アンケートフィルタ群に二重外枠ボーダーが付かないこと");
  assert.equal(portalChecks.filtersBg, "rgba(0, 0, 0, 0)", "アンケートフィルタ群の四角い灰色帯が付かないこと");
  assert.equal(portalChecks.filtersPad, "0px", "アンケートフィルタ群に余計な外余白が付かないこと");
  assert.equal(portalChecks.cardBorderTop, "1px", "課題・アンケートカード上辺が1px枠で囲まれること");
  assert.equal(portalChecks.cardRadius, "8px", "課題・アンケートカードに DADS 角丸 (8px) が適用されていること");
  assert.equal(portalChecks.stripeWidth, "3px", "科目カラーが左内側3px縦アクセントであること");
  assert.equal(portalChecks.stripeTop, "8px");
  assert.equal(portalChecks.stripeLeft, "5px");

  // 2) クラスプロファイル: Web Learning 整形が常時有効＆角丸なし
  await page.goto("https://ksmapy.kokugakuin.ac.jp/__e2e__/ui-parity-cp");
  await page.waitForSelector("a.cpFuncPanel[data-unipa-wl-done='1']", { timeout: 10000 });
  const cpChecks = await page.evaluate(() => {
    const grid = document.querySelector(".jgMenuArea.unipa-weblearning-grid");
    const cs = grid ? getComputedStyle(grid) : null;
    return {
      gridBorder: cs?.borderTopWidth,
      gridBg: cs?.backgroundColor,
      svgCount: document.querySelectorAll("a.cpFuncPanel .unipa-weblearning-icon svg").length,
      wlTitleDisplay: getComputedStyle(document.querySelector(".textWeblearning")).display,
      yobiRadius: getComputedStyle(document.querySelector("#funcLeftContent .yobiContArea")).borderTopLeftRadius
    };
  });
  assert.equal(cpChecks.gridBorder, "0px", "Web Learning上段に公式青二重外枠が残らないこと");
  assert.equal(cpChecks.gridBg, "rgba(0, 0, 0, 0)", "Web Learning上段の公式薄青背景が透明化されていること");
  assert.ok(cpChecks.svgCount >= 1, "Web Learningカード整形が常時効くこと");
  assert.equal(cpChecks.wlTitleDisplay, "none", "Web Learning見出しが非表示であること");
  assert.equal(cpChecks.yobiRadius, "0px", "左曜日パネルが角丸なし(0px)であること");

  // 3) ダークモードポータル: アイコン化・カード補助ボタン・直行タブ装飾・SVGマスクアイコンが常時有効＆角丸なし
  await storageSet({
    "unipa.settings": {
      ...(prevSettings || {}),
      themeMode: "dark",
      dashboardEnabled: true,
      portalLessonBoxEnabled: true,
      portalLessonButtonIconsEnabled: true
    }
  });
  await page.goto("https://ksmapy.kokugakuin.ac.jp/__e2e__/ui-parity-portal");
  await page.waitForSelector("#portalSupport .unipa-portal-nav-shortcut", { timeout: 10000 });
  const darkPortalChecks = await page.evaluate(() => {
    const infoIcon = document.querySelector(".infoIcon");
    const infoCs = infoIcon ? getComputedStyle(infoIcon) : null;
    const infoBeforeCs = infoIcon ? getComputedStyle(infoIcon, "::before") : null;
    const navShortcut = document.querySelector("#portalSupport .unipa-portal-nav-shortcut");
    const lessonArea = document.querySelector("#portalLessonList .lessonArea");
    const link = document.querySelector("#portalLessonList .lessonKeijiArea a");
    const dateSpan = document.querySelector("#portalLessonList .lessonKeijiArea .textDate");
    const detail = document.querySelector("#portalLessonList .lessonDetail");
    return {
      attrIconBtn: document.documentElement.dataset.unipaLessonIconButtons ?? null,
      lessonSvgCount: document.querySelectorAll(".unipa-lesson-btn-svg, .unipa-lesson-iconized, .unipa-lesson-copy-btn").length,
      shortcutSvgCount: document.querySelectorAll("#portalSupport .unipa-portal-nav-shortcut__icon").length,
      shortcutRadius: navShortcut ? getComputedStyle(navShortcut).borderTopLeftRadius : "",
      infoBeforeMask: infoBeforeCs?.maskImage || infoBeforeCs?.webkitMaskImage || "none",
      infoRadius: infoCs?.borderTopLeftRadius,
      lessonRadius: lessonArea ? getComputedStyle(lessonArea).borderTopLeftRadius : "",
      linkColor: link ? getComputedStyle(link).color : "",
      dateColor: dateSpan ? getComputedStyle(dateSpan).color : "",
      detailColor: detail ? getComputedStyle(detail).color : ""
    };
  });
  assert.equal(darkPortalChecks.attrIconBtn, "true", "ボタンアイコン化属性が常時有効であること");
  assert.ok(darkPortalChecks.lessonSvgCount >= 2, "授業ボタンアイコン化とカード補助ボタンが常時有効であること");
  assert.ok(darkPortalChecks.shortcutSvgCount >= 2, "直行タブのアイコン装飾が常時有効であること");
  assert.notEqual(darkPortalChecks.shortcutRadius, "999px", "直行タブがピル丸角にならないこと");
  assert.ok(String(darkPortalChecks.infoBeforeMask).includes("data:image/svg+xml"), "ダーク時の .infoIcon がSVGマスク化されること");
  assert.equal(darkPortalChecks.infoRadius, "0px", "ダーク時の .infoIcon が角丸なし(0px)であること");
  assert.equal(darkPortalChecks.lessonRadius, "0px", "授業ボックスが角丸なし(0px)であること");
  assert.equal(darkPortalChecks.linkColor, "rgb(124, 192, 255)", "ダーク時のポータルリンク色が暗い青に沈まず明色で見やすいこと");
  assert.equal(darkPortalChecks.dateColor, "rgb(194, 200, 214)", "ダーク時の日付文字色が背景に沈まないこと");
  assert.equal(darkPortalChecks.detailColor, "rgb(194, 200, 214)", "ダーク時の補助文字色が背景に沈まないこと");

  await page.close();
});

test("popup再編・UI改善: テンプレート撤去・等幅フォント独立・ON件数ピル・保存バー＆Undo・親OFF理由付き無効化・全画面詳細一括開閉", async (t) => {
  const prevSettings = await storageGet("unipa.settings");
  t.after(async () => { await storageSet({ "unipa.settings": prevSettings || {} }); });

  await storageSet({
    "unipa.settings": {
      ...(prevSettings || {}),
      extensionEnabled: true,
      monospaceFontEnabled: false,
      dashboardEnabled: false,
      autoQuestionnaireRefreshMode: "off",
      autosaveEnabled: true,
      classProfileAutoExpandEnabled: true
    }
  });

  const popup = await context.newPage();
  t.after(async () => { await popup.close().catch(() => {}); });
  await popup.setViewportSize({ width: 420, height: 580 });
  await popup.goto(`chrome-extension://${extensionId}/src/popup/popup.html`);
  await popup.waitForFunction(() => Boolean(document.body.dataset.unipaThemeMode));

  // 0) 初期待機時は保存バーが非表示(is-idle)、テンプレート/モダンUI/標準リセット撤去・等幅フォント独立・ON件数ピルを確認
  const initialLayout = await popup.evaluate(() => ({
    barIdle: document.getElementById("saveStatusBar")?.classList.contains("is-idle"),
    presetCount: document.querySelectorAll("[data-quick-preset]").length,
    hasMonospace: Boolean(document.getElementById("monospaceFontEnabled")),
    summaryCounts: Array.from(document.querySelectorAll(".summary-count")).map((el) => el.textContent?.trim() || ""),
    hasRemoved: Boolean(
      document.getElementById("modernUiEnabled") ||
      document.getElementById("quickPresetCard") ||
      document.getElementById("resetDefaultSettingsButton") ||
      document.getElementById("submissionValidationEnabled") ||
      document.getElementById("keepaliveEnabled") ||
      document.getElementById("dashboardShowLearning")
    ),
    hasSessionText: (document.body.textContent || "").includes("セッション維持")
  }));
  assert.equal(initialLayout.barIdle, true, "初期状態で保存バーが待機非表示(is-idle)になっていない");
  assert.equal(initialLayout.presetCount, 0, "案A採用によりポップアップからプリセットが削除されていること");
  assert.equal(initialLayout.hasMonospace, true, "等幅フォントが独立設定として存在すること");
  assert.ok(initialLayout.summaryCounts.some((t) => /^\d+\/\d+ ON$/.test(t)), `詳細グループにON件数ピルが出ていない: ${JSON.stringify(initialLayout.summaryCounts)}`);
  assert.equal(initialLayout.hasRemoved, false, "削除済み設定項目がpopupに残っている");
  assert.equal(initialLayout.hasSessionText, false, "セッション維持の文言がpopupに残っている");

  // 1) 別タブ (#tab-tasks) 切替後の変更で上部保存バーが表示され、項目別「保存済み」＆Undoが効く
  await popup.locator("#tab-tasks").click();
  await popup.uncheck("#autosaveEnabled");
  await popup.waitForFunction(() =>
    (document.getElementById("message")?.textContent || "").includes("保存しました") &&
    !document.getElementById("undoSettingsButton")?.hidden, null, { timeout: 10000 });

  const saveUi = await popup.evaluate(() => {
    const bar = document.getElementById("saveStatusBar")?.getBoundingClientRect();
    const msg = document.getElementById("message");
    const rowBadge = document.getElementById("autosaveEnabled")?.closest("label")?.querySelector(".save-badge");
    return {
      barTop: bar ? Math.round(bar.top) : -1,
      barBottom: bar ? Math.round(bar.bottom) : -1,
      msgText: msg?.textContent?.trim() || "",
      msgSavedClass: Boolean(msg?.classList.contains("is-saved")),
      badgeText: rowBadge?.textContent?.trim() || ""
    };
  });
  assert.ok(saveUi.barTop >= 0 && saveUi.barBottom < 140, `保存ステータスバーが画面上部にない: ${JSON.stringify(saveUi)}`);
  assert.equal(saveUi.msgSavedClass, true);
  assert.ok(saveUi.msgText === "「下書きの自動保存」を保存しました", `項目名入りの保存メッセージでない: ${saveUi.msgText}`);
  assert.equal(saveUi.badgeText, "保存済み");

  // Undo ボタンで元の値 (true) に戻る
  await popup.locator("#undoSettingsButton").click();
  await popup.waitForFunction(() => document.getElementById("autosaveEnabled")?.checked === true, null, { timeout: 10000 });
  assert.equal((await storageGet("unipa.settings"))?.autosaveEnabled, true, "Undoで直前の設定に戻らない");

  // 2) 親OFF時の子設定無効化＋理由表示: dashboardEnabled=false
  await popup.locator("#tab-today").click();
  const depState = await popup.evaluate(() => {
    const dt = document.getElementById("dashboardShowTasks");
    const ai = document.getElementById("autosaveInterval");
    return {
      dtDisabled: Boolean(dt?.disabled),
      dtGroupReason: document.querySelector("#group-dashboard-contents .group-reason")?.textContent?.trim() || "",
      aiValue: Number(ai?.value || 0),
      removedPresent: [
        "modernUiEnabled", "quickPresetCard", "resetDefaultSettingsButton",
        "dashboardWidth", "dashboardPosition", "dashboardCollapsed", "dashboardShowMetrics",
        "dashboardShowNotices", "dashboardShowLinks", "dashboardShowRouteButtons",
        "wizardShowQuestionnaires", "uiScale", "showBanner", "showToast",
        "classProfileAutoExpandMon", "showAssignmentSearchPanel", "showMaterialsSearchPanel",
        "showProcessingText", "showLegacyDialogMarkers"
      ].filter((id) => Boolean(document.getElementById(id)))
    };
  });
  assert.equal(depState.dtDisabled, true, "ダッシュボードOFF時に内容トグルが無効化されない");
  assert.ok(depState.dtGroupReason.includes("学習ダッシュボード"));
  assert.deepEqual(depState.removedPresent, [], `廃止済み設定UIが残存している: ${depState.removedPresent.join(",")}`);

  // 親をONにすると子が即有効化され、理由表示も消える
  await popup.check("#dashboardEnabled");
  await popup.waitForFunction(() =>
    document.getElementById("dashboardShowTasks")?.disabled === false, null, { timeout: 10000 });

  // 3) 全画面設定 (?view=full) でも初期は詳細グループを全展開せず、#toggleDetailsButton で一括開閉できる
  const full = await context.newPage();
  t.after(async () => { await full.close().catch(() => {}); });
  await full.setViewportSize({ width: 1200, height: 800 });
  await full.goto(`chrome-extension://${extensionId}/src/popup/popup.html?view=full`);
  await full.waitForSelector("#toggleDetailsButton:not([hidden])", { timeout: 10000 });
  const initialOpenDetails = await full.evaluate(() =>
    document.querySelectorAll('details.settings-section[data-detail-group="true"][open]').length
  );
  assert.equal(initialOpenDetails, 0, "全画面設定でも初期状態で詳細がすべて開いてしまっている");
  await full.locator("#toggleDetailsButton").click();
  const openedDetails = await full.evaluate(() => ({
    openCount: document.querySelectorAll('details.settings-section[data-detail-group="true"][open]').length,
    totalCount: document.querySelectorAll('details.settings-section[data-detail-group="true"]').length,
    btnText: document.getElementById("toggleDetailsButton")?.textContent?.trim() || ""
  }));
  assert.equal(openedDetails.openCount, openedDetails.totalCount, "詳細をすべて開くボタンで展開されない");
  assert.equal(openedDetails.btnText, "詳細を閉じる");
});

test("ダッシュボード修正＆角丸廃止・不要機能撤去: 均等2列・統一セクション枠・角丸0px・文言/ボタン削除", async (t) => {
  const prevSettings = await storageGet("unipa.settings");
  t.after(async () => { await storageSet({ "unipa.settings": prevSettings || {} }); });

  await storageSet({
    "unipa.settings": {
      ...(prevSettings || {}),
      extensionEnabled: true,
      themeMode: "dark",
      dashboardEnabled: true
    }
  });

  const page = await openFakePortal();
  t.after(async () => { await page.close().catch(() => {}); });
  await page.setViewportSize({ width: 1360, height: 900 });
  await page.waitForSelector("#unipa-learning-dashboard details.unipa-accordion-section", { timeout: 10000 });

  const checks = await page.evaluate(() => {
    const dash = document.getElementById("unipa-learning-dashboard");
    const sections = Array.from(dash.querySelectorAll(".unipa-dashboard-grid > details.unipa-accordion-section"));
    const rects = sections.map((s) => s.getBoundingClientRect());
    const secStyle = sections[0] ? getComputedStyle(sections[0]) : null;
    const sumStyle = sections[0]?.querySelector(":scope > summary") ? getComputedStyle(sections[0].querySelector(":scope > summary")) : null;
    const actionTexts = Array.from(dash.querySelectorAll(".unipa-dashboard__actions button")).map((b) => b.textContent.trim());
    const tabTexts = Array.from(dash.querySelectorAll(".unipa-dashboard__tabs button")).map((b) => b.textContent.trim());
    return {
      hasSessionText: (dash.textContent || "").includes("セッション維持"),
      hasMetrics: Boolean(dash.querySelector(".unipa-metrics, .unipa-metric")),
      actionTexts,
      tabTexts,
      sectionCount: sections.length,
      leftW: rects[0] ? Math.round(rects[0].width) : 0,
      rightW: rects[1] ? Math.round(rects[1].width) : 0,
      secBorder: secStyle?.borderTopWidth || "",
      secBorderBottom: secStyle?.borderBottomWidth || "",
      secBorderLeft: secStyle?.borderLeftWidth || "",
      secBorderRight: secStyle?.borderRightWidth || "",
      secBg: secStyle?.backgroundColor || "",
      secRadius: secStyle?.borderRadius || "",
      sumRadius: sumStyle?.borderRadius || ""
    };
  });

  assert.equal(checks.hasSessionText, false, "ダッシュボードにセッション維持文言が残っている");
  assert.equal(checks.hasMetrics, false, "廃止済みのヘッダー件数バッジが残っている");
  assert.deepEqual(checks.actionTexts, ["課題検索"], `ダッシュボード右上のボタンは課題検索のみであること: ${JSON.stringify(checks.actionTexts)}`);
  assert.ok(!checks.tabTexts.some((t) => t.includes("時間割") || t.includes("成績") || t.includes("お知らせ")), `廃止タブが残っている: ${JSON.stringify(checks.tabTexts)}`);
  assert.ok(checks.sectionCount >= 2, "概要2カラムセクションが描画されていない");
  assert.ok(Math.abs(checks.leftW - checks.rightW) <= 4, `概要2カラムが均等幅でない: left=${checks.leftW}, right=${checks.rightW}`);
  assert.equal(checks.secBorder, "1px", "アコーディオンパネル上辺に1px枠線があること");
  assert.equal(checks.secBorderBottom, "1px", "アコーディオンパネル下辺に1px枠線があること");
  assert.equal(checks.secBorderLeft, "1px", "アコーディオンパネル左辺に1px枠線があること");
  assert.equal(checks.secBorderRight, "1px", "アコーディオンパネル右辺に1px枠線があること");
  assert.notEqual(checks.secBg, "rgba(0, 0, 0, 0)", "アコーディオンセクションに統一トナル背景が付くこと");
  assert.equal(checks.secRadius, "8px", "アコーディオンセクションに DADS 角丸 (8px) が適用されていること");
  assert.equal(checks.sumRadius, "8px", "アコーディオン見出しバーに DADS 角丸 (8px) が適用されていること");

  // 3段階サイズ切替（小 / 標準 / 大）と高さ順・storage 永続化・popup セレクト連動
  const measureHeight = () => page.evaluate(() => {
    const dash = document.getElementById("unipa-learning-dashboard");
    return {
      size: dash?.dataset.dashboardSize || "",
      height: Math.round(dash?.getBoundingClientRect().height || 0),
      titleSize: dash?.querySelector(".unipa-dashboard__title h2")
        ? getComputedStyle(dash.querySelector(".unipa-dashboard__title h2")).fontSize
        : ""
    };
  });
  const normalMeasure = await measureHeight();
  assert.equal(normalMeasure.size, "normal", "既定サイズが normal であること");

  await page.locator('[data-unipa-dashboard-size="compact"]').click();
  await page.waitForFunction(() => document.getElementById("unipa-learning-dashboard")?.dataset.dashboardSize === "compact", null, { timeout: 5000 });
  const compactMeasure = await measureHeight();
  assert.ok(compactMeasure.height < normalMeasure.height, `小サイズ(${compactMeasure.height}px)は標準(${normalMeasure.height}px)より低いこと`);
  await page.waitForTimeout(200);
  const storedAfterCompact = await storageGet("unipa.settings");
  assert.equal(storedAfterCompact?.dashboardSize, "compact", "compact が storage に保存されること");

  await page.locator('[data-unipa-dashboard-size="large"]').click();
  await page.waitForFunction(() => document.getElementById("unipa-learning-dashboard")?.dataset.dashboardSize === "large", null, { timeout: 5000 });
  const largeMeasure = await measureHeight();
  assert.ok(largeMeasure.height > normalMeasure.height, `大サイズ(${largeMeasure.height}px)は標準(${normalMeasure.height}px)より高いこと`);
  await page.waitForTimeout(200);
  const storedAfterLarge = await storageGet("unipa.settings");
  assert.equal(storedAfterLarge?.dashboardSize, "large", "large が storage に保存されること");

  // popup 側 #dashboardSize と双方向同期すること
  const popupPage = await context.newPage();
  t.after(async () => { await popupPage.close().catch(() => {}); });
  await popupPage.goto(`chrome-extension://${extensionId}/src/popup/popup.html`);
  await popupPage.locator("details.settings-section", { hasText: "ダッシュボード・課題検索" }).locator("summary").click();
  await popupPage.locator("#dashboardSize").waitFor({ state: "visible", timeout: 5000 });
  assert.equal(await popupPage.locator("#dashboardSize").inputValue(), "large", "popup 側セレクトに large が反映されること");
  await popupPage.locator("#dashboardSize").selectOption("normal");
  await page.waitForFunction(() => document.getElementById("unipa-learning-dashboard")?.dataset.dashboardSize === "normal", null, { timeout: 5000 });
});

test("キーボードショートカット(g h / g p / '/')・課題詳細ワンクリックコピー・拡張OFFクリーンアップ", async (t) => {
  const prevSettings = await storageGet("unipa.settings");
  t.after(async () => { await storageSet({ "unipa.settings": prevSettings || {} }); });
  await storageSet({
    "unipa.settings": {
      extensionEnabled: true,
      modernUiEnabled: true,
      themeMode: "dark",
      dashboardEnabled: true,
      smartModeEnabled: false
    }
  });

  // 1) キーボードショートカット (g h, g p, /, 入力欄内無効)
  const page = await context.newPage();
  t.after(async () => { await page.close().catch(() => {}); });
  await page.route("https://ksmapy.kokugakuin.ac.jp/__e2e__/shortcuts", (route) => {
    const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>ショートカット検証</title></head><body>
      <div id="headerForm"><header><a href="#home" onclick="window.__hits.push('home'); return false;">ホーム</a></header></div>
      <div id="menu"><a href="#profile" onclick="window.__hits.push('profile'); return false;">クラスプロファイル</a></div>
      <div id="funcContent">
        <input id="searchBox" type="search" value="" />
        <textarea id="draftArea"></textarea>
      </div>
      <script>window.__hits = [];</script>
    </body></html>`;
    return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html });
  });
  await page.goto("https://ksmapy.kokugakuin.ac.jp/__e2e__/shortcuts");
  await page.waitForFunction(() => document.documentElement.classList.contains("unipa-ext-active"), null, { timeout: 10000 });

  await page.keyboard.press("g");
  await page.keyboard.press("h");
  await page.waitForFunction(() => (window.__hits || []).includes("home"), null, { timeout: 5000 });
  // page_bridge の二重POST防止ロック (1200ms) 解除後に次ルートを検証する
  await page.waitForTimeout(1300);
  await page.keyboard.press("g");
  await page.keyboard.press("p");
  await page.waitForFunction(() => (window.__hits || []).includes("profile"), null, { timeout: 5000 });
  await page.keyboard.press("/");
  const shortcutState = await page.evaluate(() => ({
    hits: window.__hits || [],
    activeId: document.activeElement?.id || ""
  }));
  assert.deepEqual(shortcutState.hits, ["home", "profile"], `g h / g p が発火していない: ${JSON.stringify(shortcutState.hits)}`);
  assert.equal(shortcutState.activeId, "searchBox", "'/' で検索入力にフォーカスされること");

  // 入力欄フォーカス中はショートカットが誤爆しないこと
  await page.locator("#draftArea").focus();
  await page.keyboard.type("ghgp/");
  const afterTyping = await page.evaluate(() => ({
    hits: window.__hits || [],
    draft: document.getElementById("draftArea").value
  }));
  assert.deepEqual(afterTyping.hits, ["home", "profile"], "入力欄での gh / gp タイピングで遷移が誤爆しないこと");
  assert.equal(afterTyping.draft, "ghgp/", "入力欄で通常の文字入力が妨げられないこと");

  // 2) 課題詳細ページの本文・添付ファイル名ワンクリックコピー
  const assignPage = await context.newPage();
  t.after(async () => { await assignPage.close().catch(() => {}); });
  await assignPage.route("https://ksmapy.kokugakuin.ac.jp/__e2e__/assignment-copy", (route) => {
    const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>課題提出</title></head><body>
      <div id="funcHeader"><div class="cpTgtName">12345 憲法学基礎</div></div>
      <div id="funcContent">
        <div id="funcForm:kdiTstAccordion">
          <table class="singleTable">
            <tr><th>課題名</th><td>第3回判例要約レポート</td></tr>
            <tr><th>課題提出期間</th><td>2026/11/30 23:59</td></tr>
            <tr><th>課題提出方法</th><td>ファイル提出</td></tr>
            <tr><th>添付ファイル</th><td><a href="#">判例抜粋.pdf</a></td></tr>
            <tr><th>課題内容</th><td>重要判例を1000字程度で要約すること。<br>参考文献を末尾に記載すること。</td></tr>
          </table>
          <div class="btnAreaBottom"><div class="btnAreaCell alignCenter"></div></div>
        </div>
      </div>
    </body></html>`;
    return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html });
  });
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: "https://ksmapy.kokugakuin.ac.jp" });
  await assignPage.goto("https://ksmapy.kokugakuin.ac.jp/__e2e__/assignment-copy");
  await assignPage.waitForSelector("#unipa-copy-assignment-btn", { timeout: 10000 });
  await assignPage.locator("#unipa-copy-assignment-btn").click();
  await assignPage.waitForFunction(() => document.getElementById("unipa-copy-assignment-btn")?.dataset?.copied === "true", null, { timeout: 5000 });
  const copyResult = await assignPage.evaluate(async () => ({
    text: await navigator.clipboard.readText(),
    label: document.getElementById("unipa-copy-assignment-btn")?.textContent?.trim()
  }));
  assert.equal(copyResult.label, "コピーしました", "コピー完了フィードバックが表示されること");
  assert.ok(copyResult.text.includes("# 第3回判例要約レポート"), "課題タイトルが含まれること");
  assert.ok(copyResult.text.includes("判例抜粋.pdf"), "添付ファイル名が含まれること");
  assert.ok(copyResult.text.replace(/\r\n/g, "\n").includes("重要判例を1000字程度で要約すること。\n参考文献を末尾に記載すること。"), `課題本文の改行が保持されること: ${JSON.stringify(copyResult.text)}`);

  // 2.5) 拡張OFF時に全拡張要素(ゴミ箱・拡張タブ・コピーボタン)が綺麗に撤去されること
  await storageSet({ "unipa.settings": { ...(prevSettings || {}), extensionEnabled: false } });
  await assignPage.waitForFunction(() => !document.getElementById("unipa-copy-assignment-btn"), null, { timeout: 5000 });
  const leftoverExt = await assignPage.evaluate(() => document.querySelectorAll("[data-unipa-extension]").length);
  assert.equal(leftoverExt, 0, "拡張OFF時に data-unipa-extension 要素が残存しないこと");
  await storageSet({
    "unipa.settings": {
      extensionEnabled: true,
      modernUiEnabled: true,
      themeMode: "dark",
      dashboardEnabled: true,
      smartModeEnabled: false
    }
  });

  // 3) 標準設定に戻すボタンは廃止済みであること
  const popupPage = await context.newPage();
  t.after(async () => { await popupPage.close().catch(() => {}); });
  await popupPage.setViewportSize({ width: 420, height: 700 });
  await popupPage.goto(`chrome-extension://${extensionId}/src/popup/popup.html`);
  await popupPage.waitForSelector("#tab-behavior", { timeout: 10000 });
  await popupPage.locator("#tab-behavior").click();
  assert.equal(await popupPage.locator("#resetDefaultSettingsButton").count(), 0, "標準設定に戻すボタンが廃止されていること");
});

test("クラスプロファイル授業選択時のパネル維持＆即時ハイライト・削除右下取り消しトースト・アンケート巡回状態表示", async (t) => {
  const prevSettings = await storageGet("unipa.settings");
  const prevQ = await storageGet("unipa.questionnaire.entries");
  const prevHidden = await storageGet("unipa.hidden.portal-items");
  t.after(async () => {
    await storageSet({ "unipa.settings": prevSettings || {} });
    if (prevQ !== undefined) await storageSet({ "unipa.questionnaire.entries": prevQ });
    else await storageRemove("unipa.questionnaire.entries");
    if (prevHidden !== undefined) await storageSet({ "unipa.hidden.portal-items": prevHidden });
    else await storageRemove("unipa.hidden.portal-items");
  });

  await storageSet({
    "unipa.settings": {
      extensionEnabled: true,
      modernUiEnabled: true,
      themeMode: "dark",
      dashboardEnabled: true,
      classProfileAutoExpandEnabled: true,
      smartModeEnabled: false
    },
    "unipa.hidden.portal-items": {}
  });
  await storageRemove("unipa.questionnaire.entries");

  // 1) アンケート未巡回 → 「巡回していません」 / 巡回済み0件 → 「すべて回答済み」 + 削除時の右下取り消しトースト
  const portalPage = await context.newPage();
  t.after(async () => { await portalPage.close().catch(() => {}); });
  await portalPage.route("https://ksmapy.kokugakuin.ac.jp/__e2e__/ux-portal**", (route) => {
    const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>K-SMAPY portal</title></head><body>
      <header><form id="headerForm"><nav><ul><li><a class="ui-commandlink ui-widget headerBtn" href="#"><span>setting</span><span>setting</span></a></li></ul></nav></form></header>
      <div id="portalDate"><span class="dateDisp">2026/11/22(日)</span></div>
      <div id="portalSupport">
        <div class="ui-tabs ui-widget">
          <ul class="ui-tabs-nav"><li class="ui-tabs-selected ui-state-active"><a href="#tab-imp">重要</a></li></ul>
          <div class="ui-tabs-panels"><div id="tab-imp" class="ui-tabs-panel">
            <ul class="ui-datalist-data">
              <li id="ux-row-keiji" class="ui-datalist-item"><span><span class="signPortal signPortalKeiji">掲示</span><span class="textDate">2099/11/25</span><a class="textTitle" href="#k1">休講のお知らせテスト</a><span class="textFrom">[教務課]</span></span></li>
            </ul>
          </div></div>
        </div>
      </div>
      <div id="mainWrapBottomPortal"></div>
    </body></html>`;
    return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html });
  });

  await portalPage.goto("https://ksmapy.kokugakuin.ac.jp/__e2e__/ux-portal");
  await portalPage.waitForSelector("#unipa-learning-dashboard", { timeout: 10000 });
  const unsurveyedText = await portalPage.locator("#unipa-learning-dashboard").innerText();
  assert.ok(unsurveyedText.includes("巡回していません"), `アンケート未巡回時に「巡回していません」が出ない: ${unsurveyedText}`);

  // 巡回済み（fetchedAt あり・未回答 0 件）なら「すべて回答済み」に変わる
  await storageSet({
    "unipa.questionnaire.entries": {
      entries: [{ id: "q-done-ux", type: "アンケート", title: "完了アンケート", lessonName: "法学基礎", status: "answered", statusText: "回答済" }],
      fetchedAt: new Date().toISOString()
    }
  });
  await portalPage.reload();
  await portalPage.waitForSelector("#unipa-learning-dashboard", { timeout: 10000 });
  const surveyedText = await portalPage.locator("#unipa-learning-dashboard").innerText();
  assert.ok(surveyedText.includes("すべて回答済み"), `巡回済み0件時に「すべて回答済み」が出ない: ${surveyedText}`);

  // 掲示のゴミ箱ボタンを押すと右下に「削除しました」＋「取り消し」トーストが出現し、取り消しで復元される
  await portalPage.waitForSelector("#ux-row-keiji .unipa-trash-btn", { timeout: 5000 });
  await portalPage.locator("#ux-row-keiji .unipa-trash-btn").click();
  await portalPage.waitForSelector("#unipa-hidden-undo-toast", { timeout: 5000 });
  const toastState = await portalPage.evaluate(() => {
    const toast = document.getElementById("unipa-hidden-undo-toast");
    const rect = toast?.getBoundingClientRect();
    const cs = toast ? getComputedStyle(toast) : null;
    return {
      text: toast?.textContent || "",
      position: cs?.position || "",
      inBottomRight: Boolean(rect && rect.right > window.innerWidth / 2 && rect.bottom > window.innerHeight / 2),
      rowHidden: getComputedStyle(document.getElementById("ux-row-keiji")).display === "none"
    };
  });
  assert.ok(toastState.text.includes("削除しました") && toastState.text.includes("取り消し"), `右下トースト文言が不正: ${toastState.text}`);
  assert.equal(toastState.position, "fixed");
  assert.equal(toastState.inBottomRight, true, "削除トーストが画面右下に配置されていない");
  assert.equal(toastState.rowHidden, true, "削除対象行が非表示になっていない");

  await portalPage.locator("#unipa-hidden-undo-toast .unipa-hidden-undo-toast__undo").click();
  await portalPage.waitForFunction(() => !document.getElementById("unipa-hidden-undo-toast") && getComputedStyle(document.getElementById("ux-row-keiji")).display !== "none", null, { timeout: 5000 });

  // 1a) 公式一覧・巡回結果に存在しない古い非表示項目はポータル表示時に自動整理され、現役項目は維持される
  await storageSet({
    "unipa.hidden.portal-items": {
      "hid:notice:休講のお知らせテスト|教務課": { key: "hid:notice:休講のお知らせテスト|教務課", type: "掲示", title: "休講のお知らせテスト", lessonName: "教務課" },
      "hid:notice:掲載終了した古いお知らせ|教務課": { key: "hid:notice:掲載終了した古いお知らせ|教務課", type: "掲示", title: "掲載終了した古いお知らせ", lessonName: "教務課" },
      "hid:enq:終了した古いアンケート|法学基礎": { key: "hid:enq:終了した古いアンケート|法学基礎", type: "アンケート", title: "終了した古いアンケート", lessonName: "法学基礎" }
    }
  });
  await portalPage.reload();
  await portalPage.waitForSelector("#unipa-learning-dashboard", { timeout: 10000 });
  await portalPage.waitForTimeout(400);
  const prunedStored = await storageGet("unipa.hidden.portal-items");
  assert.equal(Boolean(prunedStored?.["hid:notice:休講のお知らせテスト|教務課"]), true, "公式一覧に残っている現役の非表示掲示は維持されること");
  assert.equal(Boolean(prunedStored?.["hid:notice:掲載終了した古いお知らせ|教務課"]), false, "公式一覧から消えた古い非表示掲示が自動削除されること");
  assert.equal(Boolean(prunedStored?.["hid:enq:終了した古いアンケート|法学基礎"]), false, "巡回済み一覧から消えた古い非表示アンケートが自動削除されること");
  await storageSet({ "unipa.hidden.portal-items": {} });

  // 1b) 右上「pyon」設定オーバーレイ内の「更新情報」「全画面」も新しいタブで開きオーバーレイが閉じる
  await portalPage.waitForSelector("#unipa-ksmappyon-settings-button", { timeout: 5000 });
  await portalPage.locator("#unipa-ksmappyon-settings-button").click();
  await portalPage.waitForSelector("#unipa-settings-overlay iframe.unipa-settings-frame", { timeout: 5000 });
  const overlayFrame = portalPage.frameLocator("#unipa-settings-overlay iframe.unipa-settings-frame");
  await overlayFrame.locator("#openUpdateInfoButton").waitFor({ timeout: 5000 });
  const overlayUpdateTabPromise = context.waitForEvent("page", { timeout: 10000 });
  await overlayFrame.locator("#openUpdateInfoButton").click();
  const overlayUpdateTab = await overlayUpdateTabPromise;
  t.after(async () => { await overlayUpdateTab.close().catch(() => {}); });
  await overlayUpdateTab.waitForLoadState("domcontentloaded");
  assert.ok(overlayUpdateTab.url().includes("src/welcome/welcome.html?mode=update"), `右上設定オーバーレイから更新情報が新タブで開かない: ${overlayUpdateTab.url()}`);
  await portalPage.waitForFunction(() => !document.getElementById("unipa-settings-overlay"), null, { timeout: 5000 });

  await portalPage.locator("#unipa-ksmappyon-settings-button").click();
  await portalPage.waitForSelector("#unipa-settings-overlay iframe.unipa-settings-frame", { timeout: 5000 });
  await overlayFrame.locator("#openFullSettingsButton").waitFor({ state: "visible", timeout: 5000 });
  const overlayFullTabPromise = context.waitForEvent("page", { timeout: 10000 });
  await overlayFrame.locator("#openFullSettingsButton").click();
  const overlayFullTab = await overlayFullTabPromise;
  t.after(async () => { await overlayFullTab.close().catch(() => {}); });
  await overlayFullTab.waitForLoadState("domcontentloaded");
  assert.ok(overlayFullTab.url().includes("src/popup/popup.html?view=full"), `右上設定オーバーレイから全画面設定が新タブで開かない: ${overlayFullTab.url()}`);
  await portalPage.waitForFunction(() => !document.getElementById("unipa-settings-overlay"), null, { timeout: 5000 });

  // 1c) 設定オーバーレイ: aria-expanded 遷移・"/" で検索フォーカス・Escape で検索クリア→2回目 Escape でオーバーレイ閉鎖＆フォーカス復元
  assert.equal(await portalPage.locator("#unipa-ksmappyon-settings-button").getAttribute("aria-haspopup"), "dialog");
  await portalPage.locator("#unipa-ksmappyon-settings-button").click();
  await portalPage.waitForSelector("#unipa-settings-overlay iframe.unipa-settings-frame", { timeout: 5000 });
  assert.equal(await portalPage.locator("#unipa-ksmappyon-settings-button").getAttribute("aria-expanded"), "true");
  await overlayFrame.locator("#settingsSearchInput").waitFor({ state: "visible", timeout: 5000 });
  await overlayFrame.locator("#tab-today").click();
  await portalPage.keyboard.press("/");
  assert.equal(
    await overlayFrame.locator("#settingsSearchInput").evaluate((el) => document.activeElement === el),
    true,
    "`/` キーで検索欄へフォーカスすること"
  );
  await overlayFrame.locator("#settingsSearchInput").fill("ダーク");
  await portalPage.keyboard.press("Escape");
  assert.equal(await overlayFrame.locator("#settingsSearchInput").inputValue(), "", "1回目の Escape で検索欄がクリアされること");
  assert.equal(await portalPage.locator("#unipa-settings-overlay").count(), 1, "検索クリア時はオーバーレイが閉じないこと");
  await portalPage.keyboard.press("Escape");
  await portalPage.waitForFunction(() => !document.getElementById("unipa-settings-overlay"), null, { timeout: 5000 });
  assert.equal(await portalPage.locator("#unipa-ksmappyon-settings-button").getAttribute("aria-expanded"), "false");
  assert.equal(
    await portalPage.locator("#unipa-ksmappyon-settings-button").evaluate((el) => document.activeElement === el),
    true,
    "オーバーレイ閉鎖後に設定ボタンへフォーカスが戻ること"
  );

  // 2) クラスプロファイル: 授業選択時にパネルが閉じず、クリック0msで即時ハイライトが移ること
  const cpPage = await context.newPage();
  t.after(async () => { await cpPage.close().catch(() => {}); });
  await cpPage.route("https://ksmapy.kokugakuin.ac.jp/__e2e__/ux-cp**", (route) => {
    const url = new URL(route.request().url());
    const sel = url.searchParams.get("c") || "1";
    const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>クラスプロファイル</title></head><body>
      <div id="mainWrapBottom">
        <div id="funcLeftContent">
          <div class="ui-panel yobiContArea" id="ux-yobi-mon">
            <div class="ui-panel-titlebar"><span class="ui-panel-title">月曜</span><a class="ui-panel-titlebar-icon" href="#"><span class="ui-icon ui-icon-plusthick"></span></a></div>
            <div class="ui-panel-content" style="display:none">
              <div class="classJigen">1限</div>
              <div class="classList">
                <div class="ui-outputpanel ${sel === "1" ? "targetClass" : ""}" id="ux-course-1"><a class="ctrl-globalFixed" href="#c1" onclick="event.preventDefault(); window.__clickedCourse = 1;">法学総論</a></div>
                <div class="ui-outputpanel ${sel === "2" ? "targetClass" : ""}" id="ux-course-2"><a class="ctrl-globalFixed" href="#c2" onclick="event.preventDefault(); window.__clickedCourse = 2;">憲法入門</a></div>
              </div>
            </div>
            <input type="hidden" id="funcLeftForm:yobiPanel1_collapsed" value="true">
          </div>
        </div>
        <div id="funcContent"><div class="cpTopArea"><span class="cpTgtName">${sel === "2" ? "憲法入門" : "法学総論"}</span></div></div>
      </div>
    </body></html>`;
    return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html });
  });

  await cpPage.goto("https://ksmapy.kokugakuin.ac.jp/__e2e__/ux-cp?c=1");
  await cpPage.waitForSelector("#ux-yobi-mon .ui-panel-content", { timeout: 10000 });
  const beforeClick = await cpPage.evaluate(() => ({
    panelDisplay: getComputedStyle(document.querySelector("#ux-yobi-mon .ui-panel-content")).display,
    collapsedVal: document.getElementById("funcLeftForm:yobiPanel1_collapsed")?.value,
    targetBg: getComputedStyle(document.getElementById("ux-course-1")).backgroundColor
  }));
  assert.notEqual(beforeClick.panelDisplay, "none", "サーバーがdisplay:noneで返してもパネルが開いた状態で描画されること");
  assert.equal(beforeClick.panelDisplay, "grid", "時限ありパネルはgridレイアウトで開くこと");
  assert.equal(beforeClick.collapsedVal, "false", "パネル展開状態のhidden inputがfalseに同期されること");
  assert.notEqual(beforeClick.targetBg, "rgba(0, 0, 0, 0)", "公式 .targetClass にハイライト背景が適用されること");

  // 2つ目の授業をクリックした瞬間にハイライトが即移動し、パネルが閉じないこと
  await cpPage.locator("#ux-course-2 a").click();
  const afterClick = await cpPage.evaluate(() => ({
    course2Current: document.getElementById("ux-course-2")?.classList.contains("unipa-cp-current-course"),
    course2Nav: document.getElementById("ux-course-2")?.classList.contains("is-navigating"),
    course1Prev: document.getElementById("ux-course-1")?.classList.contains("unipa-cp-prev-target"),
    panelDisplay: getComputedStyle(document.querySelector("#ux-yobi-mon .ui-panel-content")).display,
    collapsedVal: document.getElementById("funcLeftForm:yobiPanel1_collapsed")?.value
  }));
  assert.equal(afterClick.course2Current, true, "授業クリック直後に新科目へ即時ハイライトが移ること");
  assert.equal(afterClick.course2Nav, true, "授業クリック直後に遷移中インジケータが付くこと");
  assert.equal(afterClick.course1Prev, true, "旧選択科目のハイライトが即座に消灯すること");
  assert.notEqual(afterClick.panelDisplay, "none", "授業クリック時にパネルが閉じないこと");
  assert.equal(afterClick.collapsedVal, "false");

  // サーバーが display:none 付きHTMLで再描画しても（次ページ遷移相当）パネルが閉じないこと
  await cpPage.goto("https://ksmapy.kokugakuin.ac.jp/__e2e__/ux-cp?c=2");
  await cpPage.waitForSelector("#ux-course-2.targetClass", { timeout: 10000 });
  const afterNav = await cpPage.evaluate(() => ({
    panelDisplay: getComputedStyle(document.querySelector("#ux-yobi-mon .ui-panel-content")).display,
    target2Bg: getComputedStyle(document.getElementById("ux-course-2")).backgroundColor
  }));
  assert.notEqual(afterNav.panelDisplay, "none", "授業選択後の遷移先ページでもパネルが閉じないこと");
  assert.notEqual(afterNav.target2Bg, "rgba(0, 0, 0, 0)", "遷移後の .targetClass に即ハイライトが当たること");
});

test("等幅フォント(公式font.cssワイルドカード上書き＋アイコン保護)と3UI設定(時間割アイコン化・カード補助ボタン・クラスプロファイル整形)の切替", async (t) => {
  const prevSettings = await storageGet("unipa.settings");
  t.after(async () => { await storageSet({ "unipa.settings": prevSettings || {} }); });

  await storageSet({
    "unipa.settings": {
      extensionEnabled: true,
      themeMode: "dark",
      monospaceFontEnabled: false,
      portalLessonBoxEnabled: true,
      portalLessonButtonIconsEnabled: true,
      portalLessonCardAssistEnabled: true,
      classProfileRefineEnabled: true,
      classProfileAutoExpandEnabled: true,
      smartModeEnabled: false
    }
  });

  // 1) 公式 font.css.xhtml 相当の * { font-family } & a/label/input/textarea !important 下でも等幅が全要素に効き、アイコンは壊れない
  const portalPage = await context.newPage();
  t.after(async () => { await portalPage.close().catch(() => {}); });
  await portalPage.route("https://ksmapy.kokugakuin.ac.jp/__e2e__/mono-and-toggles**", (route) => route.fulfill({
    status: 200,
    contentType: "text/html; charset=utf-8",
    body: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>K-SMAPY toggles</title>
      <style>
        * { font-family: "-apple-system", "Helvetica Neue", "Yu Gothic", sans-serif; }
        a, label, input, textarea { font-family: "-apple-system", "Helvetica Neue", "Yu Gothic", sans-serif !important; }
        .btnSearch span::before { content: "5"; font-family: unipa_pc !important; }
        .fa { font-family: FontAwesome; }
      </style></head><body>
      <div id="mono-div">日本語テキストABC123</div>
      <a id="mono-link" href="#x">リンク文字</a>
      <input id="mono-input" value="入力欄" />
      <textarea id="mono-textarea">本文入力</textarea>
      <button id="mono-search" class="btnSearch"><span>検索</span></button>
      <i id="mono-fa" class="fa fa-search"></i>
      <div id="portalSchedule2">
        <ul class="ui-datalist-data">
          <li class="ui-datalist-item"><div class="lessonArea"><div class="ui-panel-content"><div class="lessonMain">
            <div class="lessonTitle">民法入門</div>
            <div class="lessonBtnArea">
              <button type="button" class="ui-button"><span class="ui-button-text">シラバス照会</span></button>
              <button type="button" class="ui-button"><span class="ui-button-text">クラスプロファイル</span></button>
            </div>
          </div></div></div></li>
        </ul>
      </div>
      <div id="mainWrapBottomPortal"></div>
    </body></html>`
  }));

  await portalPage.goto("https://ksmapy.kokugakuin.ac.jp/__e2e__/mono-and-toggles");
  await portalPage.waitForSelector(".unipa-lesson-btn-svg", { timeout: 10000 });
  await portalPage.waitForSelector(".unipa-lesson-copy-btn", { timeout: 10000 });

  const offFont = await portalPage.evaluate(() => ({
    divFont: getComputedStyle(document.getElementById("mono-div")).fontFamily,
    linkFont: getComputedStyle(document.getElementById("mono-link")).fontFamily,
    inputFont: getComputedStyle(document.getElementById("mono-input")).fontFamily
  }));
  assert.ok(!offFont.divFont.includes("Consolas") && !offFont.linkFont.includes("Consolas"), `等幅OFF時は公式フォントであること: ${JSON.stringify(offFont)}`);

  // 等幅フォントをONにすると公式 font.css の * / !important を上書きして全テキスト要素に効き、アイコンフォントは維持される
  await storageSet({
    "unipa.settings": {
      extensionEnabled: true,
      themeMode: "dark",
      monospaceFontEnabled: true,
      portalLessonBoxEnabled: true,
      portalLessonButtonIconsEnabled: true,
      portalLessonCardAssistEnabled: true,
      classProfileRefineEnabled: true,
      classProfileAutoExpandEnabled: true,
      smartModeEnabled: false
    }
  });
  await portalPage.waitForFunction(() => document.documentElement.dataset.unipaMonospace === "true", null, { timeout: 5000 });
  const onFont = await portalPage.evaluate(() => ({
    divFont: getComputedStyle(document.getElementById("mono-div")).fontFamily,
    linkFont: getComputedStyle(document.getElementById("mono-link")).fontFamily,
    inputFont: getComputedStyle(document.getElementById("mono-input")).fontFamily,
    textareaFont: getComputedStyle(document.getElementById("mono-textarea")).fontFamily,
    searchBeforeFont: getComputedStyle(document.querySelector("#mono-search span"), "::before").fontFamily,
    faFont: getComputedStyle(document.getElementById("mono-fa")).fontFamily
  }));
  assert.ok(onFont.divFont.includes("Consolas"), `divに等幅フォントが効いていない: ${onFont.divFont}`);
  assert.ok(onFont.linkFont.includes("Consolas"), `a(公式!important)に等幅フォントが効いていない: ${onFont.linkFont}`);
  assert.ok(onFont.inputFont.includes("Consolas"), `input(公式!important)に等幅フォントが効いていない: ${onFont.inputFont}`);
  assert.ok(onFont.textareaFont.includes("Consolas"), `textarea(公式!important)に等幅フォントが効いていない: ${onFont.textareaFont}`);
  assert.ok(onFont.searchBeforeFont.includes("unipa_pc"), `公式ボタンのアイコン疑似要素(unipa_pc)が壊れている: ${onFont.searchBeforeFont}`);
  assert.ok(onFont.faFont.includes("FontAwesome"), `FontAwesomeアイコンが壊れている: ${onFont.faFont}`);

  // 2) 時間割ボタンのアイコン化 OFF & 授業カードの補助ボタン OFF で即座に元へ戻る
  await storageSet({
    "unipa.settings": {
      extensionEnabled: true,
      themeMode: "dark",
      monospaceFontEnabled: false,
      portalLessonBoxEnabled: true,
      portalLessonButtonIconsEnabled: false,
      portalLessonCardAssistEnabled: false,
      classProfileRefineEnabled: true,
      classProfileAutoExpandEnabled: true,
      smartModeEnabled: false
    }
  });
  await portalPage.waitForFunction(() =>
    document.querySelectorAll(".unipa-lesson-btn-svg").length === 0 &&
    document.querySelectorAll(".unipa-lesson-copy-btn").length === 0, null, { timeout: 5000 });
  const portalAfterOff = await portalPage.evaluate(() => ({
    iconAttr: document.documentElement.dataset.unipaLessonIconButtons ?? null,
    btnText: document.querySelector("#portalSchedule2 .lessonBtnArea button")?.textContent?.trim() || ""
  }));
  assert.equal(portalAfterOff.iconAttr, null, "時間割ボタンのアイコン化OFFで属性が外れること");
  assert.equal(portalAfterOff.btnText, "シラバス照会", "時間割ボタンのアイコン化OFFで公式テキストボタンへ復元されること");

  // 3) クラスプロファイルの整形 ON -> OFF 切替 (Web Learning復元・左メニュー整形解除・自動展開とダーク可読性は維持)
  const cpPage = await context.newPage();
  t.after(async () => { await cpPage.close().catch(() => {}); });
  await cpPage.route("https://ksmapy.kokugakuin.ac.jp/__e2e__/cp-refine-toggle**", (route) => route.fulfill({
    status: 200,
    contentType: "text/html; charset=utf-8",
    body: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>クラスプロファイル</title>
      <style>.textWeblearning { display: block; }</style></head><body>
      <div id="mainWrapBottom">
        <div id="funcLeftContent">
          <div class="ui-panel yobiContArea" id="cp-ref-mon">
            <div class="ui-panel-titlebar"><span class="ui-panel-title">月曜</span></div>
            <div class="ui-panel-content" style="display:none">
              <div class="classJigen">1限</div>
              <div class="classList"><div class="ui-outputpanel targetClass"><a class="ctrl-globalFixed" href="#c1">刑法総論</a></div></div>
            </div>
          </div>
        </div>
        <div id="funcContent">
          <div class="cpTopArea"><span class="cpTgtName">刑法総論</span></div>
          <h2 class="textWeblearning">Web Learning</h2>
          <div class="jgMenuArea">
            <a class="cpFuncPanel" href="#"><span>課題提出</span><br><span class="menuEng">Submission</span></a>
          </div>
        </div>
      </div>
    </body></html>`
  }));

  await cpPage.goto("https://ksmapy.kokugakuin.ac.jp/__e2e__/cp-refine-toggle");
  await cpPage.waitForSelector("a.cpFuncPanel[data-unipa-wl-done='1']", { timeout: 10000 });
  const cpOn = await cpPage.evaluate(() => ({
    attrRefine: document.documentElement.dataset.unipaCpRefine || "",
    wlTitleDisplay: getComputedStyle(document.querySelector(".textWeblearning")).display,
    svgCount: document.querySelectorAll("a.cpFuncPanel .unipa-weblearning-icon svg").length,
    rowCount: document.querySelectorAll("#funcLeftContent .unipa-cp-course-row").length
  }));
  assert.equal(cpOn.attrRefine, "true");
  assert.equal(cpOn.wlTitleDisplay, "none");
  assert.equal(cpOn.svgCount, 1);
  assert.equal(cpOn.rowCount, 1);

  await storageSet({
    "unipa.settings": {
      extensionEnabled: true,
      themeMode: "dark",
      monospaceFontEnabled: false,
      portalLessonBoxEnabled: true,
      portalLessonButtonIconsEnabled: false,
      portalLessonCardAssistEnabled: false,
      classProfileRefineEnabled: false,
      classProfileAutoExpandEnabled: true,
      smartModeEnabled: false
    }
  });
  await cpPage.waitForFunction(() =>
    !("unipaCpRefine" in document.documentElement.dataset) &&
    document.querySelectorAll("a.cpFuncPanel .menuEng").length === 1, null, { timeout: 5000 });
  const cpOff = await cpPage.evaluate(() => {
    const panel = document.querySelector("a.cpFuncPanel");
    return {
      wlTitleDisplay: getComputedStyle(document.querySelector(".textWeblearning")).display,
      svgCount: document.querySelectorAll("a.cpFuncPanel .unipa-weblearning-icon svg").length,
      rowCount: document.querySelectorAll("#funcLeftContent .unipa-cp-course-row").length,
      yobiContentDisplay: getComputedStyle(document.querySelector("#cp-ref-mon .ui-panel-content")).display,
      panelBg: panel ? getComputedStyle(panel).backgroundColor : ""
    };
  });
  assert.notEqual(cpOff.wlTitleDisplay, "none", "クラスプロファイルの整形OFF時はWeb Learning公式見出しが復元すること");
  assert.equal(cpOff.svgCount, 0, "クラスプロファイルの整形OFF時はWeb LearningのSVGカードが解除されること");
  assert.equal(cpOff.rowCount, 0, "クラスプロファイルの整形OFF時は左メニュー行整形が解除されること");
  assert.notEqual(cpOff.yobiContentDisplay, "none", "クラスプロファイルの整形OFFでも曜日自動展開ONならパネルは開いたままであること");
  assert.equal(cpOff.panelBg, "rgb(32, 36, 45)", "整形OFF+ダークモード時も公式a.cpFuncPanelが暗色背景で読めること");
});

test("ログイン直後 Pky00102.xhtml の FOUC 真っ白フリーズ救済と /uprx/up/pk/pky001/ ログインタブ自動閉鎖", async (t) => {
  const prevSettings = await storageGet("unipa.settings");
  t.after(async () => { await storageSet({ "unipa.settings": prevSettings || {} }); });

  await storageSet({
    "unipa.settings": {
      ...(prevSettings || {}),
      extensionEnabled: true,
      themeMode: "dark",
      autoLoginClickEnabled: false,
      closeStaleLoginTabsEnabled: true,
      hideFooterEnabled: true
    }
  });

  const routeHandler = (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/uprx/css/visible.css") {
      return route.fulfill({
        status: 200,
        contentType: "text/css; charset=utf-8",
        body: "* { visibility: visible !important; }"
      });
    }
    if (url.pathname === "/uprx/up/pk/pky001/" || (url.pathname === "/uprx/up/pk/pky001/Pky00101.xhtml" && !url.searchParams.has("guestlogin"))) {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>K-SMAPYII</title></head><body>
          <form id="loginForm">
            <a id="pcLogin" href="https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pky001/Pky00102.xhtml" target="_blank" rel="noopener noreferrer">K-SMAPYIIログイン＜PC版＞</a>
          </form>
        </body></html>`
      });
    }
    if (url.pathname === "/uprx/up/pk/pky001/Pky00101.xhtml" && url.searchParams.has("guestlogin")) {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>ゲスト画面</title></head><body><div id="funcContent"><h1>シラバス照会</h1></div></body></html>`
      });
    }
    if (url.pathname === "/uprx/up/pk/pky001/Pky00102.xhtml") {
      // frameComponent.js の load 取りこぼしで *{visibility:hidden;} が解除されない白画面フリーズ状態を再現
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>K-SMAPYII</title>
          <style>*{visibility:hidden;}</style></head><body>
          <form id="headerForm"><header><a href="#top">TOP</a><nav><ul><li><a class="headerBtn" href="#"><span>setting</span><span>setting</span></a></li></ul></nav></header></form>
          <div id="mainWrap"><div id="portalSupport"><div class="ui-tabs"><ul class="ui-tabs-nav"><li class="ui-state-active"><a href="#t1">重要</a></li></ul><div class="ui-tabs-panels"><div id="t1"><ul class="ui-datalist-data"></ul></div></div></div></div><div id="mainWrapBottomPortal"></div></div>
          <footer>footer</footer>
        </body></html>`
      });
    }
    return route.continue();
  };

  await context.route("https://ksmapy.kokugakuin.ac.jp/uprx/**", routeHandler);
  t.after(async () => { await context.unroute("https://ksmapy.kokugakuin.ac.jp/uprx/**", routeHandler).catch(() => {}); });

  // ゲストログインタブは閉じられてはいけない
  const guestTab = await context.newPage();
  t.after(async () => { await guestTab.close().catch(() => {}); });
  await guestTab.goto("https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pky001/Pky00101.xhtml?guestlogin=Kmh006", { waitUntil: "domcontentloaded" });

  // ログイン入口 (/uprx/up/pk/pky001/) を開き、session 記録クリア後でも URL 判定で閉じられることを検証
  const loginTab = await context.newPage();
  t.after(async () => { await loginTab.close().catch(() => {}); });
  await loginTab.goto("https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pky001/", { waitUntil: "domcontentloaded" });
  await evalStorage(() => chrome.storage.session.clear().catch(() => {}));

  const [portalTab] = await Promise.all([
    context.waitForEvent("page"),
    loginTab.click("#pcLogin")
  ]);
  t.after(async () => { await portalTab.close().catch(() => {}); });

  // 1) FOUC 真っ白フリーズが自動救済されて画面全体が可視になり、かつフッター非表示設定も維持されること
  await portalTab.waitForFunction(() =>
    document.documentElement.dataset.unipaFoucRescued === "true" &&
    getComputedStyle(document.body).visibility === "visible", null, { timeout: 10000 });
  const portalState = await portalTab.evaluate(() => ({
    bodyVis: getComputedStyle(document.body).visibility,
    headerVis: getComputedStyle(document.getElementById("headerForm")).visibility,
    footerDisplay: getComputedStyle(document.querySelector("footer")).display,
    rescued: document.documentElement.dataset.unipaFoucRescued || "",
    route: document.documentElement.dataset.unipaPage || ""
  }));
  assert.equal(portalState.bodyVis, "visible", "FOUC 救済後に body が可視になること");
  assert.equal(portalState.headerVis, "visible", "FOUC 救済後にヘッダーが可視になること");
  assert.equal(portalState.footerDisplay, "none", "FOUC 救済が非表示設定(.unipa-user-hidden)を壊さないこと");
  assert.equal(portalState.route, "portal", "Pky00102.xhtml が portal として認識されること");

  // 2) ログインに使った /uprx/up/pk/pky001/ タブが自動で閉じ、ゲストタブは残ること
  const deadline = Date.now() + 8000;
  while (!loginTab.isClosed() && Date.now() < deadline) {
    await portalTab.waitForTimeout(150);
  }
  if (!loginTab.isClosed()) {
    const diag = await evalStorage(async () => {
      const bag = await chrome.storage.local.get(["unipa.settings", "unipa.page.state"]);
      const tabs = await chrome.tabs.query({ url: "*://ksmapy.kokugakuin.ac.jp/*" }).catch(() => []);
      return {
        closeEnabled: bag["unipa.settings"]?.closeStaleLoginTabsEnabled,
        pageState: bag["unipa.page.state"],
        tabs: tabs.map((tab) => ({ id: tab.id, windowId: tab.windowId, pinned: tab.pinned, url: tab.url }))
      };
    }).catch((e) => ({ err: String(e) }));
    assert.fail(`ログインに使った /uprx/up/pk/pky001/ タブが自動で閉じませんでした: ${JSON.stringify(diag)}`);
  }
  assert.equal(loginTab.isClosed(), true, "ログインに使った /uprx/up/pk/pky001/ タブが自動で閉じること");
  assert.equal(guestTab.isClosed(), false, "ゲストログイン (?guestlogin=) のタブは誤って閉じないこと");
});

test("UI磨き込み一式: 重要タブ枠統一・4タブアイコン・ダッシュボード簡素化・終日予定削除＆ダーク名入りトースト・月表示非表示・CP左パネル改善", async (t) => {
  const prevSettings = await storageGet("unipa.settings");
  const prevDeadlines = await storageGet("unipa.deadline.entries");
  const prevQ = await storageGet("unipa.questionnaire.entries");
  const prevHidden = await storageGet("unipa.hidden.portal-items");
  t.after(async () => {
    await storageSet({ "unipa.settings": prevSettings || {} });
    if (prevDeadlines !== undefined) await storageSet({ "unipa.deadline.entries": prevDeadlines });
    else await storageRemove("unipa.deadline.entries");
    if (prevQ !== undefined) await storageSet({ "unipa.questionnaire.entries": prevQ });
    else await storageRemove("unipa.questionnaire.entries");
    if (prevHidden !== undefined) await storageSet({ "unipa.hidden.portal-items": prevHidden });
    else await storageRemove("unipa.hidden.portal-items");
  });

  await storageSet({
    "unipa.settings": {
      ...(prevSettings || {}),
      extensionEnabled: true,
      themeMode: "dark",
      dashboardEnabled: true,
      portalConsolidationEnabled: true,
      hideMonthScheduleTabEnabled: false,
      classProfileRefineEnabled: true,
      classProfileAutoExpandEnabled: true,
      classProfileSidebarFontSize: 16,
      profileCountBadgeEnabled: true
    },
    "unipa.deadline.entries": [
      { id: "ui52-t1", type: "課題", title: "第5回レポート", lessonName: "国際政治B", date: "2099/11/30 23:59", source: "profile" }
    ],
    "unipa.questionnaire.entries": [
      { id: "ui52-q1", type: "アンケート", title: "授業アンケ第1回", lessonName: "比較政治入門", date: "2099/11/28 23:59", status: "unanswered" }
    ],
    "unipa.hidden.portal-items": {}
  });

  const portalUrl = "https://ksmapy.kokugakuin.ac.jp/__e2e__/ui-polish-portal";
  const cpUrl = "https://ksmapy.kokugakuin.ac.jp/__e2e__/ui-polish-cp";
  const handler = (route) => {
    const url = route.request().url();
    if (url === portalUrl) {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>K-SMAPYII</title>
        <style>
          .signPortal { display: inline-block; min-width: 9em; font-size: 0.9em; border: solid 2px #cc0000; }
          .signPortalKadai { border: solid 2px #005882; }
          .signPortalEnquete { border: solid 2px #b27246; }
        </style></head><body>
          <div id="headerForm"><header><a href="#">TOP</a></header></div>
          <div id="mainWrapBottomPortal">
            <div id="portalSupport">
              <div class="ui-tabs ui-widget">
                <ul class="ui-tabs-nav ui-widget-header">
                  <li class="ui-state-default ui-tabs-selected ui-state-active"><a href="#tab-imp">重要</a></li>
                  <li class="ui-state-default"><a href="#tab-due">期限あり</a></li>
                </ul>
                <div class="ui-tabs-panels">
                  <div id="tab-imp" class="ui-tabs-panel"><ul class="ui-datalist-data">
                    <li class="ui-datalist-item"><span><span class="signPortal signPortalKeiji signPortalLetterSpace">掲示</span><span class="textDate">2099/10/01</span><a class="textTitle" href="#">公式お知らせ</a></span></li>
                  </ul></div>
                  <div id="tab-due" class="ui-tabs-panel" style="display:none"><ul class="ui-datalist-data"></ul></div>
                </div>
              </div>
            </div>
            <div id="portalCont">
              <div class="ui-tabs ui-widget">
                <ul class="ui-tabs-nav">
                  <li id="li-day" class="ui-state-default ui-tabs-selected ui-state-active"><a href="#panel-day">日表示</a></li>
                  <li id="li-month" class="ui-state-default"><a href="#panel-month">月表示</a></li>
                  <li id="li-courses" class="ui-state-default"><a href="#panel-courses">履修授業</a></li>
                </ul>
                <div class="ui-tabs-panels">
                  <div id="panel-day" class="ui-tabs-panel">
                    <div id="portalDate"><p><span class="dateDisp">2099/10/07(水)</span></p></div>
                    <div id="portalSchedule1">
                      <h3><span class="portalTitle">終日</span></h3>
                      <div class="myscheduleArea"><p><button type="button" class="ui-button"><span class="ui-button-text">マイスケジュール追加</span></button></p></div>
                      <div class="ourscheduleArea">
                        <p id="allday-row-1"><span class="keijiTitle"></span><a href="#" class="ui-commandlink">第1回 導入 講義</a></p>
                      </div>
                    </div>
                  </div>
                  <div id="panel-month" class="ui-tabs-panel" style="display:none"><div>月表示</div></div>
                  <div id="panel-courses" class="ui-tabs-panel" style="display:none"><div id="portalLessonList"></div></div>
                </div>
              </div>
            </div>
          </div>
        </body></html>`
      });
    }
    if (url === cpUrl) {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>クラスプロファイル</title>
        <style>
          .ui-button-icon-only .ui-icon { position: absolute; top: 50%; left: 50%; margin-top: -8px; margin-left: -8px; width: 16px; height: 16px; }
          .changeGakki .ui-button { left: 0.2em; top: -0.2em; font-size: 1.2em; width: 2em; height: 1.2em; }
        </style></head><body>
          <div id="mainWrapBottom">
            <div id="funcLeftContent">
              <div class="openshutArea">
                <button id="cp-openshut" class="ui-button ui-button-icon-only openshutBtn" type="button"><span class="ui-icon fa fa-chevron-circle-left">◀</span><span class="ui-button-text">ui-button</span></button>
                <div class="portalSub"><div class="portalSubDetail"><div class="jugyoListArea">
                  <div class="changeGakki">
                    <button id="cp-prev-term" class="ui-button ui-state-default ui-button-icon-only" type="button"><span class="ui-button-icon-left ui-icon fa fa-arrow-circle-left">←</span><span class="ui-button-text">ui-button</span></button>
                    <span class="currentNendo">2026年度 後期</span>
                    <button id="cp-next-term" class="ui-button ui-state-default ui-button-icon-only" type="button"><span class="ui-button-icon-left ui-icon fa fa-arrow-circle-right">→</span><span class="ui-button-text">ui-button</span></button>
                  </div>
                  <div id="yobi-tue" class="ui-panel yobiContArea">
                    <div class="ui-panel-titlebar"><span class="ui-panel-title">火曜日</span><a class="ui-panel-titlebar-icon" href="javascript:void(0)"><span class="ui-icon ui-icon-minusthick"></span></a></div>
                    <div class="ui-panel-content">
                      <div class="ui-outputpanel classJigen">3限</div>
                      <div class="classList"><div id="cp-row-q" class="ui-outputpanel"><a href="#" class="ctrl-globalFixed">比較政治入門</a>(2493)<button type="button" class="ui-button ui-button-icon-only"><span class="ui-icon fa fa-book"></span></button></div></div>
                      <div class="ui-outputpanel classJigen">4限</div>
                      <div class="classList"><div id="cp-row-plain" class="ui-outputpanel"><a href="#" class="ctrl-globalFixed">政党論</a>(2515)<button type="button" class="ui-button ui-button-icon-only"><span class="ui-icon fa fa-book"></span></button></div></div>
                    </div>
                  </div>
                  <div id="yobi-vod" class="ui-panel yobiContArea">
                    <div class="ui-panel-titlebar"><span class="ui-panel-title">オンデマンド</span><a class="ui-panel-titlebar-icon" href="javascript:void(0)"><span class="ui-icon ui-icon-minusthick"></span></a></div>
                    <div class="ui-panel-content">
                      <div id="cp-vod-1" class="ui-outputpanel"><a href="#" class="ctrl-globalFixed">法と社会参加【月曜日オンデマンド】</a>(1835)</div>
                      <div id="cp-vod-2" class="ui-outputpanel"><a href="#" class="ctrl-globalFixed">科学哲学B【火曜日オンデマンド】</a>(2446)</div>
                    </div>
                  </div>
                </div></div></div>
              </div>
            </div>
            <div id="funcContent"><div class="cpTopArea"><span class="cpTgtName">政党論</span></div></div>
          </div>
        </body></html>`
      });
    }
    return route.fallback();
  };
  await context.route("https://ksmapy.kokugakuin.ac.jp/__e2e__/ui-polish-*", handler);
  t.after(async () => { await context.unroute("https://ksmapy.kokugakuin.ac.jp/__e2e__/ui-polish-*", handler).catch(() => {}); });

  // 1) ポータル検証
  const page = await context.newPage();
  t.after(async () => { await page.close().catch(() => {}); });
  await page.goto(portalUrl);
  await page.waitForSelector("#portalSupport li.ui-datalist-item[data-unipa-extension='true'] .signPortal", { timeout: 10000 });
  await page.waitForSelector("#allday-row-1 .unipa-trash-btn", { timeout: 10000 });

  const portalChecks = await page.evaluate(() => {
    const extTask = document.querySelector("#portalSupport li.ui-datalist-item[data-unipa-extension='true'] .signPortal.unipa-kind-task");
    const extEnq = document.querySelector("#portalSupport li.ui-datalist-item[data-unipa-extension='true'] .signPortal.unipa-kind-questionnaire");
    const officialSign = document.querySelector("#portalSupport li.ui-datalist-item:not([data-unipa-extension]) .signPortal");
    const tabIcons = Array.from(document.querySelectorAll("#portalSupport .ui-tabs-nav > li > a")).map((a) => ({
      text: (a.textContent || "").trim(),
      icon: a.querySelector(".unipa-portal-tab-icon")?.dataset?.unipaTabIcon || (a.querySelector(".unipa-portal-nav-shortcut__icon") ? "shortcut" : "")
    }));
    const dashHeaderText = document.querySelector("#unipa-learning-dashboard .unipa-dashboard__header")?.textContent || "";
    const dashTabLabels = Array.from(document.querySelectorAll("#unipa-learning-dashboard [data-unipa-tab]")).map((b) => b.textContent.trim());
    return {
      taskBorderW: extTask ? getComputedStyle(extTask).borderTopWidth : "",
      taskShadow: extTask ? getComputedStyle(extTask).boxShadow : "",
      enqBorderW: extEnq ? getComputedStyle(extEnq).borderTopWidth : "",
      enqShadow: extEnq ? getComputedStyle(extEnq).boxShadow : "",
      officialBorderW: officialSign ? getComputedStyle(officialSign).borderTopWidth : "",
      tabIcons,
      hasUpdatedText: dashHeaderText.includes("最終更新"),
      hasDashHiddenTab: dashTabLabels.some((l) => l.includes("非表示")),
      mySchedAddHasTrash: Boolean(document.querySelector("#portalSchedule1 .myscheduleArea .unipa-trash-btn"))
    };
  });
  assert.equal(portalChecks.taskBorderW, portalChecks.officialBorderW, "重要タブの課題枠幅が公式と一致すること");
  assert.equal(portalChecks.enqBorderW, portalChecks.officialBorderW, "重要タブのアンケート枠幅が公式と一致すること");
  assert.equal(portalChecks.taskShadow, "none", "課題枠に二重枠のbox-shadowが付かないこと");
  assert.equal(portalChecks.enqShadow, "none", "アンケート枠に二重枠のbox-shadowが付かないこと");
  for (const [label, icon] of [["重要", "important"], ["期限あり", "deadline"], ["提出済み", "submitted"], ["非表示", "hidden"]]) {
    assert.ok(portalChecks.tabIcons.some((t) => t.text.startsWith(label) && t.icon === icon), `タブ「${label}」にアイコン(${icon})が付くこと`);
  }
  assert.equal(portalChecks.hasUpdatedText, false, "ダッシュボードから最終更新表示が消えていること");
  assert.equal(portalChecks.hasDashHiddenTab, false, "ダッシュボードから非表示タブが消えていること");
  assert.equal(portalChecks.mySchedAddHasTrash, false, "マイスケジュール追加ボタン行にはゴミ箱を付けないこと");

  // 2) 終日予定の削除＋ダーク対応名入りトースト＋取り消し復元
  await page.locator("#allday-row-1 .unipa-trash-btn").click();
  await page.waitForSelector("#unipa-hidden-undo-toast", { timeout: 5000 });
  const toastChecks = await page.evaluate(() => {
    const toast = document.getElementById("unipa-hidden-undo-toast");
    const cs = getComputedStyle(toast);
    return {
      text: toast.textContent.trim(),
      bg: cs.backgroundColor,
      rowDisplay: getComputedStyle(document.getElementById("allday-row-1")).display,
      areaDisplay: getComputedStyle(document.querySelector("#portalSchedule1 .ourscheduleArea")).display
    };
  });
  assert.ok(toastChecks.text.includes("第1回 導入 講義") && toastChecks.text.includes("削除しました"), `トーストに削除した要素名が出ること: ${toastChecks.text}`);
  assert.notEqual(toastChecks.bg, "rgb(228, 226, 233)", "ダークモード時にトーストが白反転しないこと");
  assert.equal(toastChecks.rowDisplay, "none", "終日予定行が非表示になること");
  assert.equal(toastChecks.areaDisplay, "none", "全終日予定が非表示のとき空箱も隠れること");

  await page.locator("#unipa-hidden-undo-toast .unipa-hidden-undo-toast__undo").click();
  await page.waitForFunction(() => getComputedStyle(document.getElementById("allday-row-1")).display !== "none", null, { timeout: 5000 });

  // 3) 月表示タブ非表示トグル
  await storageSet({
    "unipa.settings": {
      ...(await storageGet("unipa.settings")),
      hideMonthScheduleTabEnabled: true
    }
  });
  await page.waitForFunction(() => getComputedStyle(document.getElementById("li-month")).display === "none", null, { timeout: 5000 });
  await storageSet({
    "unipa.settings": {
      ...(await storageGet("unipa.settings")),
      hideMonthScheduleTabEnabled: false
    }
  });
  await page.waitForFunction(() => getComputedStyle(document.getElementById("li-month")).display !== "none", null, { timeout: 5000 });

  // 4) クラスプロファイル左パネル（矢印ボックス・複数授業ボーダー・要対応ツールバー無し・遷移時早期適用）
  const cpPage = await context.newPage();
  t.after(async () => { await cpPage.close().catch(() => {}); });
  await cpPage.goto(cpUrl);
  await cpPage.waitForSelector("#cp-row-q[data-unipa-cp-pending='questionnaire']", { timeout: 10000 });

  const cpChecks = await cpPage.evaluate(() => {
    const checkBtn = (id) => {
      const btn = document.getElementById(id);
      const icon = btn?.querySelector(".ui-icon");
      const br = btn?.getBoundingClientRect();
      const ir = icon?.getBoundingClientRect();
      return {
        btnW: Math.round(br?.width || 0),
        btnH: Math.round(br?.height || 0),
        iconInside: Boolean(br && ir && ir.left >= br.left - 1 && ir.right <= br.right + 1 && ir.top >= br.top - 1 && ir.bottom <= br.bottom + 1)
      };
    };
    const plainBorder = getComputedStyle(document.getElementById("cp-row-plain")).borderTopColor;
    const vodBorder = getComputedStyle(document.getElementById("cp-vod-1")).borderTopColor;
    const qBorder = getComputedStyle(document.getElementById("cp-row-q")).borderTopColor;
    return {
      hasPendingToolbar: Boolean(document.getElementById("unipa-cp-sidebar-toolbar")),
      prevBtn: checkBtn("cp-prev-term"),
      nextBtn: checkBtn("cp-next-term"),
      openBtn: checkBtn("cp-openshut"),
      plainBorder,
      vodBorder,
      qBorder
    };
  });
  assert.equal(cpChecks.hasPendingToolbar, false, "要対応のみツールバーが存在しないこと");
  assert.equal(cpChecks.prevBtn.iconInside, true, "前学期左矢印アイコンがボックス内に収まること");
  assert.equal(cpChecks.nextBtn.iconInside, true, "次学期右矢印アイコンがボックス内に収まること");
  assert.equal(cpChecks.openBtn.iconInside, true, "左上開閉アイコンがボックス内に収まること");
  assert.notEqual(cpChecks.plainBorder, "rgba(0, 0, 0, 0)", "複数授業曜日の通常行に境目ボーダーが付くこと");
  assert.notEqual(cpChecks.vodBorder, "rgba(0, 0, 0, 0)", "複数オンデマンド授業に境目ボーダーが付くこと");
  assert.notEqual(cpChecks.qBorder, "rgba(0, 0, 0, 0)", "要対応科目の色ボーダーが維持されること");

  // リロード(遷移)時の DOMContentLoaded 時点で既に早期整形＋フォントサイズ＋キャッシュ済みバッジが入っていること
  await cpPage.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      window.__cpEarlyAtDcl = {
        fontSizeVar: document.documentElement.style.getPropertyValue("--unipa-cp-sidebar-font-size"),
        hasRowClass: Boolean(document.getElementById("cp-row-plain")?.classList?.contains("unipa-cp-course-row")),
        hasCachedBadge: Boolean(document.querySelector("#cp-row-q .unipa-count-sub-flag, #cp-row-q .unipa-count-flag"))
      };
    });
  });
  await cpPage.reload({ waitUntil: "domcontentloaded" });
  const earlyAtDcl = await cpPage.evaluate(() => window.__cpEarlyAtDcl);
  assert.equal(earlyAtDcl.fontSizeVar, "16px", "遷移時のDOMContentLoaded時点で左パネル文字サイズ変数が適用済みであること");
  assert.equal(earlyAtDcl.hasRowClass, true, "遷移時のDOMContentLoaded時点で左パネル行整形が適用済みであること");
  assert.equal(earlyAtDcl.hasCachedBadge, true, "遷移時のDOMContentLoaded時点でキャッシュ済み件数バッジが先行適用されること");
});

test("上部メニュー改善(案1)・背景画像(B)・カスタムカラー(C レベル2)の適用とOFF復元", async (t) => {
  const savedSettings = await storageGet("unipa.settings");
  const savedBgImage = await storageGet("unipa.custom.bg-image");
  const testUrl = "https://ksmapy.kokugakuin.ac.jp/__e2e__/custom-theme-bg-menu";
  // 1x1 有効な PNG data URL
  const samplePngDataUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

  t.after(async () => {
    await storageSet({ "unipa.settings": savedSettings || {} });
    if (savedBgImage) await storageSet({ "unipa.custom.bg-image": savedBgImage });
    else await storageRemove("unipa.custom.bg-image");
  });

  await storageRemove("unipa.custom.bg-image");
  await storageSet({
    "unipa.settings": {
      ...(savedSettings || {}),
      extensionEnabled: true,
      themeMode: "light",
      replaceHeaderLogoEnabled: false,
      showTopMenuContainer: true,
      topMenuRefineEnabled: true,
      customThemeEnabled: false,
      customBgEnabled: false,
      dashboardEnabled: false
    }
  });

  const page = await context.newPage();
  t.after(async () => { await page.close().catch(() => {}); });
  await page.route(`${testUrl}**`, (route) => {
    const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>K-SMAPY custom test</title>
      <style>
        body { background: #ffffff; color: #222222; }
        #portalSupport, .portalSubDetail { background: #f5f5f5 !important; }
      </style>
    </head><body>
      <form id="headerForm"><header><a href="#"><img id="official-uplogo" src="/uprx/images/upLogo.png" alt="K-SMAPY"></a></header></form>
      <nav id="mainMenu">
        <div id="menu">
          <div id="menuForm:mainMenu" class="ui-menu ui-menubar ui-megamenu ui-widget ui-widget-content">
            <ul class="ui-menu-list">
              <li class="ui-menuitem ui-menu-parent">
                <a href="#" class="ui-menuitem-link ui-submenu-link"><span class="ui-menuitem-text">共通</span><span class="ui-icon ui-icon-triangle-1-s"></span></a>
                <ul class="ui-widget-content ui-menu-list ui-corner-all ui-helper-clearfix ui-menu-child ui-shadow" style="display:block">
                  <table><tbody><tr>
                    <td><ul class="ui-menu-list">
                      <li id="hdr-multi" class="ui-widget-header"><h3>個人情報照会</h3></li>
                      <li class="ui-menuitem"><a class="ui-menuitem-link" href="#"><span class="ui-menuitem-text">学籍情報照会</span></a></li>
                      <li class="ui-menuitem"><a class="ui-menuitem-link" href="#"><span class="ui-menuitem-text">健康診断情報照会</span></a></li>
                    </ul></td>
                    <td><ul class="ui-menu-list">
                      <li id="hdr-single" class="ui-widget-header"><h3>アンケート回答</h3></li>
                      <li class="ui-menuitem"><a class="ui-menuitem-link" href="#"><span class="ui-menuitem-text">アンケート回答</span></a></li>
                    </ul></td>
                  </tr></tbody></table>
                </ul>
              </li>
              <li class="ui-menuitem ui-menu-parent">
                <a href="#" class="ui-menuitem-link ui-submenu-link"><span class="ui-menuitem-text">教務</span></a>
                <ul class="ui-menu-child" style="display:none">
                  <table><tbody><tr>
                    <td><ul class="ui-menu-list">
                      <li class="ui-widget-header"><h3>シラバス</h3></li>
                      <li class="ui-menuitem"><a id="official-syllabus-link" class="ui-menuitem-link" href="#" onclick="window.__clickedTarget='シラバス照会';return false;"><span class="ui-menuitem-text">シラバス照会</span></a></li>
                    </ul></td>
                  </tr></tbody></table>
                </ul>
              </li>
              <li class="ui-menuitem ui-menu-parent">
                <a href="#" class="ui-menuitem-link ui-submenu-link"><span class="ui-menuitem-text">履修関連</span></a>
                <ul class="ui-menu-child" style="display:none">
                  <table><tbody><tr>
                    <td><ul class="ui-menu-list">
                      <li class="ui-widget-header"><h3>時間割</h3></li>
                      <li class="ui-menuitem"><a id="official-timetable-link" class="ui-menuitem-link" href="#" onclick="window.__clickedTarget='学生時間割表';return false;"><span class="ui-menuitem-text">学生時間割表</span></a></li>
                      <li class="ui-menuitem"><a class="ui-menuitem-link" href="#"><span class="ui-menuitem-text">教員時間割表</span></a></li>
                    </ul></td>
                  </tr></tbody></table>
                </ul>
              </li>
              <li class="ui-menuitem ui-menu-parent">
                <a href="#" class="ui-menuitem-link ui-submenu-link"><span class="ui-menuitem-text">成績・出欠</span></a>
                <ul class="ui-menu-child" style="display:none">
                  <table><tbody><tr>
                    <td><ul class="ui-menu-list">
                      <li class="ui-widget-header"><h3>成績</h3></li>
                      <li class="ui-menuitem"><a id="official-grades-link" class="ui-menuitem-link" href="#" onclick="window.__clickedTarget='成績照会';return false;"><span class="ui-menuitem-text">成績照会</span></a></li>
                    </ul></td>
                    <td><ul class="ui-menu-list">
                      <li class="ui-widget-header"><h3>出欠管理</h3></li>
                      <li class="ui-menuitem"><a id="official-attendance-link" class="ui-menuitem-link" href="#" onclick="window.__clickedTarget='学生出欠状況確認';return false;"><span class="ui-menuitem-text">学生出欠状況確認</span></a></li>
                    </ul></td>
                  </tr></tbody></table>
                </ul>
              </li>
            </ul>
          </div>
        </div>
      </nav>
      <div id="mainWrapBottomPortal">
        <div id="portalSupport"><div class="ui-tabs"><div class="ui-tabs-panels"><div class="ui-tabs-panel"><div id="datalist-inner" class="ui-datalist-content ui-widget-content"><a id="sample-link" href="#x">掲示リンク</a></div></div></div></div></div>
        <div id="portalSchedule2"><div id="colored-lesson" class="ui-panel ui-widget-content lessonArea unipa-course-colored">色分け授業カード</div></div>
        <div class="portalSub"><div class="portalSubDetail">インフォメーション</div></div>
      </div>
    </body></html>`;
    return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html });
  });

  await page.goto(testUrl);
  await page.waitForSelector("#unipa-top-menu-shortcuts .unipa-top-menu-chip", { timeout: 10000 });

  // 1) 案1: 重複見出し非表示・複数項目見出し維持・4クイックチップ描画＆公式リンククリック発火
  const menuChecks = await page.evaluate(() => ({
    refineAttr: document.documentElement.dataset.unipaTopMenuRefine,
    singleHeaderDisplay: getComputedStyle(document.getElementById("hdr-single")).display,
    multiHeaderDisplay: getComputedStyle(document.getElementById("hdr-multi")).display,
    chips: Array.from(document.querySelectorAll("#unipa-top-menu-shortcuts .unipa-top-menu-chip")).map((b) => b.textContent.trim())
  }));
  assert.equal(menuChecks.refineAttr, "true");
  assert.equal(menuChecks.singleHeaderDisplay, "none", "1項目のみの重複見出しが非表示になること");
  assert.notEqual(menuChecks.multiHeaderDisplay, "none", "複数項目の見出しは維持されること");
  assert.deepEqual(menuChecks.chips, ["時間割", "成績", "出欠", "シラバス"]);

  await page.locator('[data-unipa-top-shortcut="grades"]').click();
  const clicked = await page.evaluate(() => window.__clickedTarget);
  assert.equal(clicked, "成績照会", "クイックチップが公式メニューの実リンクをクリック発火すること");

  // 案1 OFF で元に戻る
  await storageSet({ "unipa.settings": { ...(await storageGet("unipa.settings")), topMenuRefineEnabled: false } });
  await page.waitForFunction(() => !document.getElementById("unipa-top-menu-shortcuts"), null, { timeout: 5000 });
  const menuOffHeaderDisplay = await page.evaluate(() => getComputedStyle(document.getElementById("hdr-single")).display);
  assert.notEqual(menuOffHeaderDisplay, "none", "案1 OFFで重複見出しが元に戻ること");

  // 2) C レベル2: 明カスタムテーマ（抹茶）と暗カスタムテーマ（ネイビー）
  await storageSet({
    "unipa.settings": {
      ...(await storageGet("unipa.settings")),
      topMenuRefineEnabled: true,
      customThemeEnabled: true,
      customThemePreset: "matcha",
      customThemeBg: "#f3f6f1",
      customThemeSurface: "#ffffff",
      customThemeText: "#1c261d",
      customThemeAccent: "#2f6f4e"
    }
  });
  await page.waitForFunction(() => document.documentElement.dataset.unipaCustomTheme === "true", null, { timeout: 5000 });
  const matchaState = await page.evaluate(() => ({
    mode: document.documentElement.dataset.unipaThemeMode,
    bodyBg: getComputedStyle(document.body).backgroundColor,
    linkColor: getComputedStyle(document.getElementById("sample-link")).color,
    logoFilter: getComputedStyle(document.getElementById("official-uplogo")).filter,
    logoBlend: getComputedStyle(document.getElementById("official-uplogo")).mixBlendMode
  }));
  assert.equal(matchaState.mode, "light", "抹茶カスタムテーマは明背景(light)判定であること");
  assert.equal(matchaState.bodyBg, "rgb(243, 246, 241)", "公式bodyが抹茶背景色に着色されること");
  assert.equal(matchaState.linkColor, "rgb(47, 111, 78)", "リンク色がアクセント色(#2f6f4e)に連動すること");
  assert.equal(matchaState.logoFilter, "none", "明カスタムでは公式ロゴに暗転invertが掛からないこと");
  assert.equal(matchaState.logoBlend, "multiply", "明カスタムでは白地ロゴがmultiplyで馴染むこと");

  // 暗カスタム（ネイビー）へ切替
  await storageSet({
    "unipa.settings": {
      ...(await storageGet("unipa.settings")),
      customThemeEnabled: true,
      customThemePreset: "navy",
      customThemeBg: "#0e1525",
      customThemeSurface: "#182238",
      customThemeText: "#e6ecf8",
      customThemeAccent: "#5aa9ff"
    }
  });
  await page.waitForFunction(() => document.documentElement.dataset.unipaThemeMode === "dark", null, { timeout: 5000 });
  const navyState = await page.evaluate(() => ({
    bodyBg: getComputedStyle(document.body).backgroundColor,
    subBg: getComputedStyle(document.querySelector(".portalSubDetail")).backgroundColor
  }));
  assert.equal(navyState.bodyBg, "rgb(14, 21, 37)", "ネイビー背景色が適用されること");
  assert.notEqual(navyState.subBg, "rgb(245, 245, 245)", "公式パネルがネイビー系サーフェスに着色されること");

  // 3) B: 背景画像ON・透過・ぼかし・リアルタイム更新・OFF撤去
  await storageSet({
    "unipa.custom.bg-image": samplePngDataUrl,
    "unipa.settings": {
      ...(await storageGet("unipa.settings")),
      customBgEnabled: true,
      customBgOverlayOpacity: 45,
      customBgBlur: 5,
      customBgPanelOpacity: 80
    }
  });
  await page.waitForSelector("#unipa-custom-bg-layer .unipa-custom-bg-image", { timeout: 5000 });
  const bgState = await page.evaluate(() => {
    const img = document.querySelector("#unipa-custom-bg-layer .unipa-custom-bg-image");
    const overlay = document.querySelector("#unipa-custom-bg-layer .unipa-custom-bg-overlay");
    return {
      attr: document.documentElement.dataset.unipaCustomBg,
      hasUrl: getComputedStyle(img).backgroundImage.includes("data:image/png;base64,"),
      filter: getComputedStyle(img).filter,
      overlayBg: getComputedStyle(overlay).backgroundColor,
      bodyBg: getComputedStyle(document.body).backgroundColor,
      panelBg: getComputedStyle(document.querySelector(".portalSubDetail")).backgroundColor,
      datalistBg: getComputedStyle(document.getElementById("datalist-inner")).backgroundColor,
      menuPanelBg: getComputedStyle(document.querySelector("#menu .ui-megamenu .ui-menu-child")).backgroundColor,
      coloredLessonBg: getComputedStyle(document.getElementById("colored-lesson")).backgroundColor
    };
  });
  assert.equal(bgState.attr, "true");
  assert.equal(bgState.hasUrl, true, "背景レイヤーに画像dataURLが設定されること");
  assert.ok(bgState.filter.includes("blur(5px)"), `ぼかしが反映されること: ${bgState.filter}`);
  assert.equal(bgState.overlayBg, "rgba(0, 0, 0, 0.45)", "背景の暗さオーバーレイが45%で反映されること");
  assert.equal(bgState.bodyBg, "rgba(0, 0, 0, 0)", "背景画像ON時はbodyが透明になって画像が見えること");
  assert.ok(bgState.panelBg.startsWith("rgba(") || bgState.panelBg.includes("/ 0.8"), `パネルが80%透過になること: ${bgState.panelBg}`);
  assert.equal(bgState.datalistBg, "rgba(0, 0, 0, 0)", "datalist内ラッパーが不透明ベタ塗りにならず透過すること");
  assert.ok(bgState.coloredLessonBg.startsWith("rgba(") || bgState.coloredLessonBg.includes("/ 0.8"), `色分け授業カードにもパネル不透明度が適用されること: ${bgState.coloredLessonBg}`);
  assert.notEqual(bgState.menuPanelBg, "rgba(0, 0, 0, 0)", `背景画像ONでも上部メニューのドロップダウンパネルが透明にならないこと: ${bgState.menuPanelBg}`);

  // 背景画像OFF・カスタムテーマOFFで完全撤去
  await storageSet({
    "unipa.settings": {
      ...(await storageGet("unipa.settings")),
      customBgEnabled: false,
      customThemeEnabled: false
    }
  });
  await page.waitForFunction(() => !document.getElementById("unipa-custom-bg-layer") && !document.documentElement.dataset.unipaCustomTheme, null, { timeout: 5000 });
  const restored = await page.evaluate(() => ({
    customBgAttr: document.documentElement.dataset.unipaCustomBg,
    customThemeAttr: document.documentElement.dataset.unipaCustomTheme,
    surfaceVar: document.documentElement.style.getPropertyValue("--unipa-surface")
  }));
  assert.equal(restored.customBgAttr, undefined);
  assert.equal(restored.customThemeAttr, undefined);
  assert.equal(restored.surfaceVar, "");

  // 4) ポップアップでダークモード準拠の画像自動配色 → ライト切替追従 → プリセット手動選択で自動調整OFF＆桜反映
  await storageSet({
    "unipa.custom.bg-image": samplePngDataUrl,
    "unipa.settings": {
      ...(await storageGet("unipa.settings")),
      themeMode: "dark",
      customBgEnabled: true,
      customBgAutoThemeEnabled: false,
      customThemeEnabled: false
    }
  });
  const popup = await context.newPage();
  t.after(async () => { await popup.close().catch(() => {}); });
  await popup.goto(`chrome-extension://${extensionId}/src/popup/popup.html`);
  await popup.waitForSelector('#customThemePresetList [data-theme-preset="sakura"]', { state: "attached", timeout: 10000 });
  await popup.evaluate(() => {
    document.querySelectorAll("#panel-today details[data-detail-group='true']").forEach((d) => { d.open = true; });
  });
  await popup.locator("#customBgAutoThemeEnabled").click();
  await popup.waitForFunction(() => document.body.dataset.unipaCustomTheme === "true", null, { timeout: 5000 });
  const autoDark = await popup.evaluate(() => ({
    mode: document.body.dataset.unipaThemeMode,
    customOn: document.getElementById("customThemeEnabled")?.checked,
    autoOn: document.getElementById("customBgAutoThemeEnabled")?.checked,
    themeModeDisabled: document.getElementById("themeMode")?.disabled,
    bg: document.getElementById("customThemeBg")?.value,
    accent: document.getElementById("customThemeAccent")?.value
  }));
  assert.equal(autoDark.customOn, true, "画像自動調整ONでカスタムカラーも自動でONになること");
  assert.equal(autoDark.autoOn, true);
  assert.equal(autoDark.mode, "dark", "ダークモード時は明るい画像でもダークモード準拠の配色になること");
  assert.equal(autoDark.themeModeDisabled, false, "自動調整ON時はテーマの色(ライト/ダーク)を切り替え可能であること");
  assert.match(autoDark.accent, /^#[0-9a-f]{6}$/i);

  // ライトモードへ切り替えると即座にライト準拠へ再調整される
  await popup.locator("#themeMode").selectOption("light");
  await popup.waitForFunction(() => document.body.dataset.unipaThemeMode === "light", null, { timeout: 5000 });

  await popup.locator('#customThemePresetList [data-theme-preset="sakura"]').click();
  await popup.waitForFunction(() => document.getElementById("customThemeAccent")?.value === "#b83b66", null, { timeout: 5000 });
  const popupTheme = await popup.evaluate(() => ({
    enabled: document.getElementById("customThemeEnabled")?.checked,
    autoOff: document.getElementById("customBgAutoThemeEnabled")?.checked === false,
    themeModeDisabled: document.getElementById("themeMode")?.disabled,
    bodyBgVar: document.body.style.getPropertyValue("--bg")
  }));
  assert.equal(popupTheme.enabled, true, "プリセット押下でカスタムカラーがONであること");
  assert.equal(popupTheme.autoOff, true, "手動プリセット押下で画像自動調整がOFFになること");
  assert.equal(popupTheme.themeModeDisabled, true, "手動カスタムカラーON時は通常テーマ選択が従属無効化されること");
  assert.equal(popupTheme.bodyBgVar, "#fbf4f6", "ポップアップ自身にも桜背景色が反映されること");
});

test("日表示の非表示維持: リンクあり終日・リンクなし終日・授業カード内掲示を削除後に再走査・DOM再描画しても復活しない", async (t) => {
  const prevSettings = await storageGet("unipa.settings");
  const prevHidden = await storageGet("unipa.hidden.portal-items");
  t.after(async () => {
    await storageSet({ "unipa.settings": prevSettings || {} });
    if (prevHidden !== undefined) await storageSet({ "unipa.hidden.portal-items": prevHidden });
    else await storageRemove("unipa.hidden.portal-items");
  });

  await storageSet({
    "unipa.settings": {
      ...(prevSettings || {}),
      extensionEnabled: true,
      dashboardEnabled: true,
      portalConsolidationEnabled: true
    },
    "unipa.hidden.portal-items": {}
  });

  const portalUrl = "https://ksmapy.kokugakuin.ac.jp/__e2e__/day-hide-persist";
  const handler = (route) => route.fulfill({
    status: 200,
    contentType: "text/html; charset=utf-8",
    body: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>K-SMAPYII</title></head><body>
      <div id="headerForm"><header><a href="#">TOP</a></header></div>
      <div id="mainWrapBottomPortal">
        <div id="portalSupport">
          <div class="ui-tabs ui-widget">
            <ul class="ui-tabs-nav ui-widget-header">
              <li class="ui-state-default ui-tabs-selected ui-state-active"><a href="#tab-imp">重要</a></li>
            </ul>
            <div class="ui-tabs-panels">
              <div id="tab-imp" class="ui-tabs-panel"><ul class="ui-datalist-data">
                <li class="ui-datalist-item"><span><span class="signPortal signPortalKeiji">掲示</span><a class="textTitle" href="#">教務課からのお知らせ</a></span></li>
              </ul></div>
            </div>
          </div>
        </div>
        <div id="portalCont">
          <div id="portalDate"><p><span class="dateDisp">2099/10/09(金)</span></p></div>
          <div id="portalSchedule1">
            <h3><span class="portalTitle">終日</span></h3>
            <div class="ourscheduleArea">
              <p id="day-allday-link"><span class="keijiTitle"></span><a href="#" class="ui-commandlink">第1回 導入講義</a></p>
              <p id="day-allday-plain">全学休講日</p>
            </div>
          </div>
          <div id="portalSchedule2">
            <h3><span class="portalTitle">時間別</span></h3>
            <div class="ui-datalist-content"><ul class="ui-datalist-data"><li class="ui-datalist-item">
              <div class="ui-panel lessonArea"><div class="ui-panel-content">
                <div class="lessonMain">
                  <p class="lessonTitle">メディア論</p>
                  <div class="lessonKeijiArea"><div class="ui-panel-content">
                    <p id="day-lesson-keiji"><span class="signPortal signPortalKeiji">掲示</span><a class="textTitle" href="#">教室変更のお知らせ</a></p>
                  </div></div>
                </div>
              </div></div>
            </li></ul></div>
          </div>
        </div>
      </div>
    </body></html>`
  });
  await context.route(portalUrl, handler);
  t.after(async () => { await context.unroute(portalUrl, handler).catch(() => {}); });

  const page = await context.newPage();
  t.after(async () => { await page.close().catch(() => {}); });
  await page.goto(portalUrl);
  await page.waitForSelector("#day-allday-link .unipa-trash-btn", { timeout: 10000 });
  await page.waitForSelector("#day-allday-plain .unipa-trash-btn", { timeout: 10000 });
  await page.waitForSelector("#day-lesson-keiji .unipa-trash-btn", { timeout: 10000 });

  // 3項目を連続クリックで非表示にする（リンクあり終日・リンクなし終日・授業カード内掲示）
  await page.locator("#day-allday-link .unipa-trash-btn").click();
  await page.locator("#day-allday-plain .unipa-trash-btn").click();
  await page.locator("#day-lesson-keiji .unipa-trash-btn").click();

  await page.waitForFunction(() => (
    getComputedStyle(document.getElementById("day-allday-link")).display === "none" &&
    getComputedStyle(document.getElementById("day-allday-plain")).display === "none" &&
    getComputedStyle(document.getElementById("day-lesson-keiji")).display === "none"
  ), null, { timeout: 5000 });

  // 公式Ajaxの部分更新を模して #portalSchedule1 / #portalSchedule2 を再構築し、MutationObserver+再走査を走らせる
  await page.evaluate(() => {
    const s1 = document.querySelector("#portalSchedule1 .ourscheduleArea");
    s1.innerHTML = [
      '<p id="day-allday-link"><span class="keijiTitle"></span><a href="#" class="ui-commandlink">第1回 導入講義</a></p>',
      '<p id="day-allday-plain">全学休講日</p>'
    ].join("");
    const lk = document.querySelector("#portalSchedule2 .lessonKeijiArea .ui-panel-content");
    lk.innerHTML = '<p id="day-lesson-keiji"><span class="signPortal signPortalKeiji">掲示</span><a class="textTitle" href="#">教室変更のお知らせ</a></p>';
  });

  // 再描画と rescan が完了するまで十分に待った後でも 3 件すべてが復活しないこと
  await page.waitForTimeout(1000);
  const afterDomRefresh = await page.evaluate(() => ({
    linkDisp: getComputedStyle(document.getElementById("day-allday-link")).display,
    plainDisp: getComputedStyle(document.getElementById("day-allday-plain")).display,
    lessonDisp: getComputedStyle(document.getElementById("day-lesson-keiji")).display,
    ourAreaDisp: getComputedStyle(document.querySelector("#portalSchedule1 .ourscheduleArea")).display
  }));
  assert.equal(afterDomRefresh.linkDisp, "none", "リンクあり終日予定がDOM再描画・再走査後に復活しないこと");
  assert.equal(afterDomRefresh.plainDisp, "none", "リンクなし終日予定がDOM再描画・再走査後に復活しないこと");
  assert.equal(afterDomRefresh.lessonDisp, "none", "授業カード内掲示がDOM再描画・再走査後に復活しないこと");
  assert.equal(afterDomRefresh.ourAreaDisp, "none", "全終日予定非表示時に空領域も隠れたままであること");

  // ページリロードしても3件すべて非表示が永続維持されること
  await page.reload();
  await page.waitForSelector("#day-lesson-keiji .unipa-trash-btn", { state: "attached", timeout: 10000 });
  await page.waitForTimeout(500);
  const afterReload = await page.evaluate(() => ({
    linkDisp: getComputedStyle(document.getElementById("day-allday-link")).display,
    plainDisp: getComputedStyle(document.getElementById("day-allday-plain")).display,
    lessonDisp: getComputedStyle(document.getElementById("day-lesson-keiji")).display
  }));
  assert.equal(afterReload.linkDisp, "none", "リロード後もリンクあり終日予定が復活しないこと");
  assert.equal(afterReload.plainDisp, "none", "リロード後もリンクなし終日予定が復活しないこと");
  assert.equal(afterReload.lessonDisp, "none", "リロード後も授業カード内掲示が復活しないこと");
});

test("セッション切れエラーページ自動復帰: タイムアウト画面で自動遷移・クールダウン抑止・別画面競合/メンテ/設定OFFは抑止", async (t) => {
  const prevSettings = await storageGet("unipa.settings");
  t.after(async () => {
    await storageSet({ "unipa.settings": prevSettings || {} });
  });

  await storageSet({
    "unipa.settings": {
      ...(prevSettings || {}),
      extensionEnabled: true,
      autoLoginClickEnabled: false,
      autoReturnOnSessionTimeoutEnabled: true
    }
  });

  const base = "https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pky001";
  const timeoutUrl = `${base}/Pky00102.xhtml?e2e_session=timeout`;
  const conflictUrl = `${base}/Pky00102.xhtml?e2e_session=conflict`;
  const maintUrl = `${base}/Pky00102.xhtml?e2e_session=maint`;
  const loginUrl = `${base}/Pky00101.xhtml?e2e_session=login`;

  const handler = (route) => {
    const url = route.request().url();
    if (url === timeoutUrl) {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>Error Page</title></head><body>
          <form id="errForm">
            <p>長時間操作が行われなかったため、タイムアウトしました。この画面を閉じて、再度ログインし直して下さい。</p>
            <a href="${loginUrl}">ログイン画面へ戻る</a>
          </form>
        </body></html>`
      });
    }
    if (url === conflictUrl) {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>Error Page</title></head><body>
          <form id="errForm">
            <p>別の画面で操作されたため処理を継続できません。ログインし直して下さい。</p>
            <a href="${loginUrl}">ログイン画面へ戻る</a>
          </form>
        </body></html>`
      });
    }
    if (url === maintUrl) {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>Error Page</title></head><body>
          <form id="errForm">
            <p>毎日 2:00〜5:00 はサービス停止です。時間をおいて再度ログインしてください。</p>
            <a href="${loginUrl}">ログイン画面へ戻る</a>
          </form>
        </body></html>`
      });
    }
    if (url === loginUrl) {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>ログイン</title></head><body>
          <form id="loginForm"><h1>ログイン</h1></form>
        </body></html>`
      });
    }
    return route.fallback();
  };
  await context.route(`${base}/*e2e_session=*`, handler);
  t.after(async () => { await context.unroute(`${base}/*e2e_session=*`, handler).catch(() => {}); });

  // 1) タイムアウト Error Page -> 自動でログイン画面へ戻る
  const page = await context.newPage();
  t.after(async () => { await page.close().catch(() => {}); });
  await page.goto(timeoutUrl);
  await page.waitForURL(loginUrl, { timeout: 6000 });
  assert.equal(page.url(), loginUrl, "セッション切れエラーページから自動的にログイン画面へ遷移すること");

  // 2) 同一タブで直後に再発した場合 -> 60秒クールダウンにより自動遷移を抑止し手動ボタン付きバナー表示
  //    かつ「この画面を閉じて」を含んでも起案パネルは絶対に表示しないこと
  await page.goto(timeoutUrl);
  await page.waitForSelector("#unipa-session-timeout-banner .unipa-session-timeout-now", { timeout: 5000 });
  await page.waitForTimeout(1300);
  assert.equal(page.url(), timeoutUrl, "クールダウン中は自動遷移ループを起こさず留まること");
  assert.equal(await page.locator("#unipa-maintenance-draft-panel").count(), 0, "タイムアウト・再ログイン画面に起案パネルを表示しないこと");
  const suppressedBanner = await page.locator("#unipa-session-timeout-banner").textContent();
  assert.ok(suppressedBanner.includes("自動復帰を停止"), `抑止メッセージが出ること: ${suppressedBanner}`);

  // 手動「ログイン画面へ戻る」ボタンからは即遷移できること
  await page.locator("#unipa-session-timeout-banner .unipa-session-timeout-now").click();
  await page.waitForURL(loginUrl, { timeout: 5000 });

  // 3) 別画面操作競合・サービス停止メンテ画面では自動復帰しない
  const safePage = await context.newPage();
  t.after(async () => { await safePage.close().catch(() => {}); });
  await safePage.goto(conflictUrl);
  await safePage.waitForTimeout(1400);
  assert.equal(safePage.url(), conflictUrl, "別画面操作競合エラーでは自動遷移しないこと");
  assert.equal(await safePage.locator("#unipa-session-timeout-banner").count(), 0);

  await safePage.goto(maintUrl);
  await safePage.waitForTimeout(1400);
  assert.equal(safePage.url(), maintUrl, "サービス停止メンテ画面では自動遷移しないこと");
  assert.equal(await safePage.locator("#unipa-session-timeout-banner").count(), 0);

  // 4) 設定 OFF 時は自動復帰しない
  await storageSet({
    "unipa.settings": {
      ...(await storageGet("unipa.settings")),
      autoReturnOnSessionTimeoutEnabled: false
    }
  });
  await safePage.goto(timeoutUrl);
  await safePage.waitForTimeout(1400);
  assert.equal(safePage.url(), timeoutUrl, "設定OFF時は自動遷移しないこと");
  assert.equal(await safePage.locator("#unipa-session-timeout-banner").count(), 0);
});

test("公式設定「テーマ設定」タブへの統合UI: 公式PrimeFaces構造再現・JSF非汚染・色/プリセット/自動配色同期・OFF撤去", async (t) => {
  const prevSettings = await storageGet("unipa.settings");
  const prevBg = await storageGet("unipa.custom.bg-image");
  const samplePng = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  t.after(async () => {
    await storageSet({ "unipa.settings": prevSettings || {} });
    if (prevBg) await storageSet({ "unipa.custom.bg-image": prevBg });
    else await storageRemove("unipa.custom.bg-image");
  });

  await storageSet({
    "unipa.custom.bg-image": samplePng,
    "unipa.settings": {
      ...(prevSettings || {}),
      extensionEnabled: true,
      themeMode: "light",
      customThemeEnabled: false,
      customBgEnabled: true,
      customBgAutoThemeEnabled: false
    }
  });

  const settingUrl = "https://ksmapy.kokugakuin.ac.jp/uprx/up/bs/bsa001/Bsa00101.xhtml?e2e_theme_tab=1";
  const handler = (route) => route.fulfill({
    status: 200,
    contentType: "text/html; charset=utf-8",
    body: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>個人設定</title></head><body>
      <div id="headerForm"><header><a href="#">TOP</a></header></div>
      <div id="funcContent">
        <form id="funcForm">
          <div id="funcForm:tabArea:themeTab">
            <table class="ui-panelgrid ui-widget framePanel" role="grid"><tbody>
              <tr class="ui-widget-content ui-panelgrid-even"><td class="ui-panelgrid-cell">
                <label class="ui-outputlabel ui-widget">カラーテーマ、フォントサイズ、メニュー表示言語を設定します。</label>
              </td></tr>
            </tbody></table>
          </div>
        </form>
      </div>
    </body></html>`
  });
  await context.route(settingUrl, handler);
  t.after(async () => { await context.unroute(settingUrl, handler).catch(() => {}); });

  const page = await context.newPage();
  t.after(async () => { await page.close().catch(() => {}); });
  await page.goto(settingUrl);
  await page.waitForSelector("#unipa-official-theme-settings .unipa-official-theme-table", { timeout: 10000 });

  // JSFフォーム非汚染: 挿入ボタンはすべてtype="button"、挿入inputにはname属性を付けないこと
  const formSafety = await page.evaluate(() => {
    const root = document.getElementById("unipa-official-theme-settings");
    const nonButtonType = Array.from(root.querySelectorAll("button")).filter((b) => b.getAttribute("type") !== "button").length;
    const namedInputs = Array.from(root.querySelectorAll("input, select, textarea")).filter((i) => i.hasAttribute("name")).length;
    return { nonButtonType, namedInputs };
  });
  assert.equal(formSafety.nonButtonType, 0, "全ボタンがtype=buttonで公式フォーム送信を誤爆しないこと");
  assert.equal(formSafety.namedInputs, 0, "全inputにname属性がなくJSF POSTへ混入しないこと");

  // テーマの色をダークへ切替 -> 即座にページへ反映＆storage保存
  await page.locator("#unipa-official-theme-settings [data-official-mode='dark']").click();
  await page.waitForFunction(() => document.documentElement.dataset.unipaThemeMode === "dark", null, { timeout: 5000 });

  // プリセット「さくら」適用 -> カスタムカラーON＆テーマモード切替が従属無効化
  await page.locator("#unipa-official-theme-settings [data-official-preset='sakura']").click();
  await page.waitForFunction(() => (
    document.documentElement.dataset.unipaCustomTheme === "true" &&
    document.querySelector("#unipa-official-theme-settings [data-official-color='customThemeAccent']")?.value === "#b83b66"
  ), null, { timeout: 5000 });
  const modeDisabled = await page.locator("#unipa-official-theme-settings [data-official-mode='dark']").isDisabled();
  assert.equal(modeDisabled, true, "手動カスタムカラーON時は通常テーマ切替ボタンが無効化されること");

  // 「画像から自動配色」ON -> テーマ切替ボタンが再有効化され、ダーク選択でダーク準拠配色へ自動調整
  await page.locator("#unipa-official-theme-settings [data-official-switch='customBgAutoThemeEnabled']").click();
  await page.waitForFunction(() => !document.querySelector("#unipa-official-theme-settings [data-official-mode='dark']")?.disabled, null, { timeout: 5000 });
  await page.locator("#unipa-official-theme-settings [data-official-mode='dark']").click();
  await page.waitForFunction(() => document.documentElement.dataset.unipaThemeMode === "dark", null, { timeout: 5000 });

  // 拡張OFFで統合パネルが完全撤去されること
  await storageSet({
    "unipa.settings": {
      ...(await storageGet("unipa.settings")),
      extensionEnabled: false
    }
  });
  await page.waitForFunction(() => !document.getElementById("unipa-official-theme-settings"), null, { timeout: 5000 });
});

test("背景画像ON時の公式アイコン保持: クラスプロファイル整形OFF時・ライトモードinfoIconのurl()を消さず、整形ON時はSVG表示へ切替", async (t) => {
  const prevSettings = await storageGet("unipa.settings");
  const prevBg = await storageGet("unipa.custom.bg-image");
  const samplePng = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  const iconPng = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mNk+M9QzwAEjAwMAB8AAgEAz8uCAAAAAElFTkSuQmCC";
  t.after(async () => {
    await storageSet({ "unipa.settings": prevSettings || {} });
    if (prevBg) await storageSet({ "unipa.custom.bg-image": prevBg });
    else await storageRemove("unipa.custom.bg-image");
  });

  await storageSet({
    "unipa.custom.bg-image": samplePng,
    "unipa.settings": {
      ...(prevSettings || {}),
      extensionEnabled: true,
      themeMode: "light",
      customThemeEnabled: false,
      customBgEnabled: true,
      customBgAutoThemeEnabled: false,
      customBgPanelOpacity: 80,
      classProfileRefineEnabled: false,
      portalCleanupEnabled: false
    }
  });

  const testUrl = "https://ksmapy.kokugakuin.ac.jp/__e2e__/cp-and-info-icon-preserve";
  const handler = (route) => route.fulfill({
    status: 200,
    contentType: "text/html; charset=utf-8",
    body: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>クラスプロファイル</title>
    <style>
      .cpFuncPanel.pnlJga023 { display: inline-block; width: 148px; height: 148px; background: url("${iconPng}") no-repeat center top; }
      .infoIcon.infoClassprofile { display: inline-block; width: 52px; height: 52px; background: url("${iconPng}") no-repeat center center; }
    </style></head><body>
      <div id="headerForm"><header><a href="#">TOP</a></header></div>
      <div id="funcLeftContent"><div class="jugyoListArea"></div></div>
      <div id="funcContent">
        <div class="portalSubDetail">
          <div class="infoBtn"><span id="info-icon-target" class="infoIcon infoClassprofile"></span><a href="#">クラスプロファイル</a></div>
        </div>
        <div class="jgMenuArea">
          <a id="cp-card-target" href="#" class="ui-commandlink ui-widget cpFuncPanel pnlJga023">
            <span class="inlineBlock">授業資料</span><br><span class="menuEng">Class material</span>
          </a>
        </div>
      </div>
    </body></html>`
  });
  await context.route(testUrl, handler);
  t.after(async () => { await context.unroute(testUrl, handler).catch(() => {}); });

  const page = await context.newPage();
  t.after(async () => { await page.close().catch(() => {}); });
  await page.goto(testUrl);
  await page.waitForFunction(() => document.documentElement.dataset.unipaCustomBg === "true", null, { timeout: 10000 });
  await page.waitForTimeout(300);

  // ケース1: 背景画像ON・ライトモード・クラスプロファイルの整形OFF時は公式アイコンurl()を保持しつつ背景半透明化
  const beforeRefine = await page.evaluate(() => {
    const card = document.getElementById("cp-card-target");
    const info = document.getElementById("info-icon-target");
    const cCs = getComputedStyle(card);
    const iCs = getComputedStyle(info);
    return {
      wlDone: card.dataset.unipaWlDone || "",
      cardBgImg: cCs.backgroundImage,
      cardBg: cCs.backgroundColor,
      infoBgImg: iCs.backgroundImage,
      infoBg: iCs.backgroundColor
    };
  });
  assert.equal(beforeRefine.wlDone, "", "整形OFF時は未整形状態のままであること");
  assert.ok(beforeRefine.cardBgImg.includes("url("), `整形OFF時のcpFuncPanel公式アイコンが消えないこと: ${beforeRefine.cardBgImg}`);
  assert.ok(beforeRefine.cardBg.startsWith("rgba(") || beforeRefine.cardBg.includes("/ 0.8"), `cpFuncPanelの背景色が半透明化されること: ${beforeRefine.cardBg}`);
  assert.ok(beforeRefine.infoBgImg.includes("url("), `ライトモード時の.infoIcon公式アイコンが消えないこと: ${beforeRefine.infoBgImg}`);
  assert.ok(beforeRefine.infoBg.startsWith("rgba(") || beforeRefine.infoBg.includes("/ 0.8"), `.infoIconの背景色が半透明化されること: ${beforeRefine.infoBg}`);

  // ケース2: クラスプロファイルの整形ONへ切り替えると data-unipa-wl-done="1" が付き SVG アイコンへ切り替わること
  await storageSet({
    "unipa.settings": {
      ...(await storageGet("unipa.settings")),
      classProfileRefineEnabled: true
    }
  });
  await page.waitForSelector("#cp-card-target[data-unipa-wl-done='1'] .unipa-weblearning-icon svg", { timeout: 5000 });
  const afterRefine = await page.evaluate(() => {
    const card = document.getElementById("cp-card-target");
    const svg = card.querySelector(".unipa-weblearning-icon svg");
    const r = svg?.getBoundingClientRect();
    return {
      cardBgImg: getComputedStyle(card).backgroundImage,
      svgVisible: Boolean(r && r.width > 0 && r.height > 0)
    };
  });
  assert.equal(afterRefine.cardBgImg, "none", "整形ON時は二重アイコン防止のため公式背景画像が消えること");
  assert.equal(afterRefine.svgVisible, true, "整形ON時は自前SVGアイコンが表示されること");
});

test("重要タブ列に「アンケート」直行ボタンが配置されクリックでアンケート画面へ遷移する", async (t) => {
  const prevSettings = await storageGet("unipa.settings");
  t.after(async () => { await storageSet({ "unipa.settings": prevSettings || {} }); });

  await storageSet({
    "unipa.settings": {
      ...(prevSettings || {}),
      extensionEnabled: true,
      smartModeEnabled: false,
      portalConsolidationEnabled: false,
      dashboardEnabled: false
    }
  });

  const testUrl = "https://ksmapy.kokugakuin.ac.jp/__e2e__/portal-shortcut-questionnaires";
  const handler = (route) => route.fulfill({
    status: 200,
    contentType: "text/html; charset=utf-8",
    body: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>ポータル</title></head><body>
      <form id="menuForm">
        <div id="menu">
          <ul class="ui-menu-list">
            <li><a id="menu-enq-link" class="ui-menuitem-link" href="#enq"><span class="ui-menuitem-text">アンケート回答</span></a></li>
            <li><a id="menu-bulletin-link" class="ui-menuitem-link" href="#bul"><span class="ui-menuitem-text">掲示板</span></a></li>
            <li><a id="menu-profile-link" class="ui-menuitem-link" href="#prof"><span class="ui-menuitem-text">クラスプロファイル</span></a></li>
          </ul>
        </div>
      </form>
      <div id="portalSupport">
        <div class="ui-tabs ui-widget">
          <ul class="ui-tabs-nav">
            <li class="ui-tabs-selected ui-state-active"><a href="#t-imp">重要</a></li>
            <li class="ui-state-default"><a href="#t-due">期限あり</a></li>
          </ul>
          <div class="ui-tabs-panels">
            <div id="t-imp" class="ui-tabs-panel"><ul class="ui-datalist-data"></ul></div>
            <div id="t-due" class="ui-tabs-panel" style="display:none"><ul class="ui-datalist-data"></ul></div>
          </div>
        </div>
      </div>
      <div id="portalCont"><div class="ui-tabs"><div id="day-panel"></div></div></div>
    </body></html>`
  });
  await context.route(testUrl, handler);
  t.after(async () => { await context.unroute(testUrl, handler).catch(() => {}); });

  const page = await context.newPage();
  t.after(async () => { await page.close().catch(() => {}); });
  await page.goto(testUrl);
  await page.waitForSelector("#unipa-ext-tab-hidden-li", { timeout: 10000 });
  await page.waitForSelector("#unipa-portal-shortcut-task-search .unipa-portal-nav-shortcut__icon", { timeout: 10000 });

  const normalChecks = await page.evaluate(() => {
    const navItems = Array.from(document.querySelectorAll("#portalSupport .ui-tabs-nav > li"));
    const hiddenIdx = navItems.findIndex((li) => li.id === "unipa-ext-tab-hidden-li");
    const shortcuts = navItems.filter((li) => li.dataset.unipaExtension === "portal-nav-shortcut");
    return {
      labels: shortcuts.map((li) => (li.textContent || "").trim()),
      iconCount: shortcuts.filter((li) => Boolean(li.querySelector(".unipa-portal-nav-shortcut__icon"))).length,
      indices: shortcuts.map((li) => navItems.indexOf(li)),
      hiddenIdx
    };
  });
  assert.deepEqual(normalChecks.labels, ["掲示", "クラスプロファイル", "アンケート", "課題検索"]);
  assert.equal(normalChecks.iconCount, 4, "全直行ボタンにSVGアイコンが付くこと");
  assert.deepEqual(
    normalChecks.indices,
    [normalChecks.hiddenIdx + 1, normalChecks.hiddenIdx + 2, normalChecks.hiddenIdx + 3, normalChecks.hiddenIdx + 4],
    "「非表示」タブの横に掲示・クラスプロファイル・アンケート・課題検索が並ぶこと"
  );

  await page.evaluate(() => {
    HTMLFormElement.prototype.submit = function () {
      window.__submittedMenuId = this.elements?.["menuForm:mainMenu_menuid"]?.value || "";
    };
  });
  await page.locator("#unipa-portal-shortcut-questionnaires a").click();
  await page.waitForFunction(() => window.__submittedMenuId === "0_1_0_0", null, { timeout: 5000 });

  const smartChecks = await page.evaluate(() => ({
    navShortcutLabels: Array.from(document.querySelectorAll('#portalSupport li[data-unipa-extension="portal-nav-shortcut"]')).map((li) => (li.textContent || "").trim()),
    smartTabCount: document.querySelectorAll('#portalSupport li[data-unipa-extension="shortcut-tab"]').length,
    hasOldDupPanel: Boolean(document.getElementById("unipa-ext-tab-questionnaires"))
  }));
  assert.deepEqual(smartChecks.navShortcutLabels, ["掲示", "クラスプロファイル", "アンケート", "課題検索"]);
  assert.equal(smartChecks.smartTabCount, 0, "ポータル整理モード廃止によりshortcut-tabは生成されないこと");
  assert.equal(smartChecks.hasOldDupPanel, false);

  // 「アンケート」横の「課題検索」ボタン押下で自動更新ウィザード（課題検索）が起動すること
  await page.locator("#unipa-portal-shortcut-task-search a").click();
  await page.waitForSelector("#unipa-update-wizard", { timeout: 5000 });
  const wizardState = await storageGet("unipa.update.wizard");
  assert.equal(wizardState?.active, true, "課題検索ボタンから updateWizard が開始されること");
  await storageRemove("unipa.update.wizard");
});

test("課題提出画面・アンケート回答画面でカスタム背景の半透明化と二重塗り抑止が機能する", async (t) => {
  const prevSettings = await storageGet("unipa.settings");
  const prevBg = await storageGet("unipa.custom.bg-image");
  t.after(async () => {
    await storageSet({ "unipa.settings": prevSettings || {} });
    if (prevBg) await storageSet({ "unipa.custom.bg-image": prevBg });
    else await storageRemove("unipa.custom.bg-image");
  });

  const samplePng = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mP8z8BQz0AEwKgBAO7jAwN2o5dNAAAAAElFTkSuQmCC";
  await storageSet({
    "unipa.custom.bg-image": samplePng,
    "unipa.settings": {
      ...(prevSettings || {}),
      extensionEnabled: true,
      themeMode: "light",
      customThemeEnabled: false,
      customBgEnabled: true,
      customBgAutoThemeEnabled: false,
      customBgPanelOpacity: 75,
      darkReaderDetected: false
    }
  });

  const assignUrl = "https://ksmapy.kokugakuin.ac.jp/__e2e__/opaque-assignment-submit";
  const questUrl = "https://ksmapy.kokugakuin.ac.jp/__e2e__/opaque-questionnaire-answer";
  const officialCss = `
    .ui-widget-content { border: 1px solid #999; background: #fcfdfd; color: #222; }
    .ui-widget-header { border: 1px solid #66cdaa; background: #66cdaa; color: #fff; }
    .ui-accordion-content.ui-widget-content { background: #fcfdfd; }
    .ui-widget-content .ui-panelgrid-cell:not(.ui-widget-header) { background: #fefefe; }
    .ui-state-default { background: #eaeaea; color: #222; }
    .ui-inputfield { background: #ffffff; color: #222; }
    .fr-box.fr-basic .fr-wrapper { background: #fff; }
    .fr-box.fr-basic .fr-element { color: #000; }
    .fr-toolbar.fr-top { background: #f0f0f0; color: #222; }
    #questArea .ui-datatable-resizable th.ui-resizable-column { background: #fff; color: #000; }
    .portalSub .yobiContArea .targetClass { background: rgba(255,192,203,0.5); }
    .btnAltColor { background: #d4a373; color: #fff; }
  `;
  const handler = (route) => {
    const url = route.request().url();
    if (url === assignUrl) {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>課題提出</title><style>${officialCss}</style></head><body>
          <div id="funcLeftContent"><div class="jugyoListArea"><div class="yobiContArea ui-panel ui-widget-content"><div class="ui-panel-content">
            <div class="targetClass ui-outputpanel"><a>対象科目</a></div>
          </div></div></div></div>
          <div id="funcContent"><form id="funcForm">
            <div id="funcForm:kdiTstAccordion" class="ui-accordion ui-widget">
              <h3 class="ui-accordion-header ui-state-default ui-state-active">課題提出</h3>
              <div id="funcForm:kdiTstAccordion:kdiTstArea" class="ui-accordion-content ui-widget-content">
                <table class="ui-panelgrid singleTable"><tbody>
                  <tr class="ui-widget-content ui-panelgrid-even">
                    <td class="ui-panelgrid-cell ui-widget-header">提出内容</td>
                    <td class="ui-panelgrid-cell tstContent">
                      <textarea id="ta-answer" class="ui-inputfield ui-inputtextarea ui-widget ui-state-default"></textarea>
                      <div id="fr-box-test" class="fr-box fr-basic fr-top">
                        <div id="fr-toolbar-test" class="fr-toolbar fr-top fr-basic"><button class="fr-command fr-btn" type="button">B</button></div>
                        <div id="fr-wrapper-test" class="fr-wrapper"><div id="fr-element-test" class="fr-element fr-view"><p>本文</p></div></div>
                        <div id="fr-second-test" class="fr-second-toolbar"><span class="fr-counter">2</span></div>
                      </div>
                      <div class="ui-fileupload ui-widget">
                        <div id="fu-bar-test" class="ui-fileupload-buttonbar ui-widget-header"><button type="button" class="ui-button ui-state-default"><span class="ui-button-text">選択</span></button></div>
                        <div id="fu-content-test" class="ui-fileupload-content ui-widget-content"><table class="ui-fileupload-files"><tbody><tr><td>report.pdf</td></tr></tbody></table></div>
                      </div>
                    </td>
                  </tr>
                </tbody></table>
              </div>
            </div>
          </form></div>
        </body></html>`
      });
    }
    return route.fulfill({
      status: 200,
      contentType: "text/html; charset=utf-8",
      body: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>アンケート回答</title><style>${officialCss}</style></head><body>
        <div id="funcContent"><form id="funcForm">
          <div class="ui-accordion ui-widget">
            <h3 class="ui-accordion-header ui-state-default ui-state-active">回答対象アンケート</h3>
            <div class="ui-accordion-content ui-widget-content">
              <div id="ctgr-panel-test" class="ui-panel ui-widget-content ctgrHeaderGrid">
                <div id="ctgr-title-test" class="ui-panel-titlebar ui-widget-header">授業利用</div>
                <div class="ui-panel-content">
                  <table id="enq-grid-test" class="ui-panelgrid enqHeaderGrid unipa-item-completed"><tbody><tr><td id="enq-grid-td-test" class="ui-panelgrid-cell">完了済み</td></tr></tbody></table>
                </div>
              </div>
            </div>
          </div>
          <fieldset class="ui-fieldset ui-widget ui-widget-content enqField">
            <div class="ui-fieldset-content">
              <div id="questArea">
                <div class="ui-datatable ui-widget ui-datatable-resizable">
                  <table>
                    <thead><tr><th id="qa-th-test" class="ui-state-default ui-resizable-column">設問</th></tr></thead>
                    <tbody class="ui-datatable-data ui-widget-content">
                      <tr class="ui-widget-content">
                        <td id="qa-td-test">
                          <div id="qa-radio-test" class="ui-radiobutton-box ui-widget ui-state-default"><span class="ui-radiobutton-icon ui-icon"></span></div>
                          <div id="qa-chk-test" class="ui-chkbox-box ui-widget ui-state-default"><span class="ui-chkbox-icon ui-icon"></span></div>
                          <textarea id="qa-ta-test" class="ui-inputfield ui-inputtextarea ui-state-default"></textarea>
                          <div id="qa-fr-wrapper" class="fr-box fr-basic"><div id="qa-fr-inner" class="fr-wrapper"><div class="fr-element">設問本文</div></div></div>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
              <button id="qa-submit-btn" type="button" class="ui-button ui-state-default btnAltColor btnAnswer"><span class="ui-button-text">回答</span></button>
            </div>
          </fieldset>
        </form></div>
      </body></html>`
    });
  };
  await context.route("https://ksmapy.kokugakuin.ac.jp/__e2e__/opaque-*", handler);
  t.after(async () => { await context.unroute("https://ksmapy.kokugakuin.ac.jp/__e2e__/opaque-*", handler).catch(() => {}); });

  const page = await context.newPage();
  t.after(async () => { await page.close().catch(() => {}); });

  const measureOpacity = () => page.evaluate(() => {
    const parseAlpha = (bg) => {
      if (!bg || bg === "transparent") return 0;
      const slash = bg.match(/\/\s*([0-9.]+)\s*\)/);
      if (slash) return parseFloat(slash[1]);
      const rgba = bg.match(/rgba\([^,]+,[^,]+,[^,]+,\s*([0-9.]+)\s*\)/);
      if (rgba) return parseFloat(rgba[1]);
      return 1;
    };
    const effOpacityOf = (el) => {
      if (!el) return null;
      let remain = 1;
      let cur = el;
      while (cur && cur.nodeType === 1 && cur !== document.documentElement) {
        remain *= (1 - parseAlpha(getComputedStyle(cur).backgroundColor));
        cur = cur.parentElement;
      }
      return 1 - remain;
    };
    const root = document.getElementById("funcContent") || document.body;
    const opaque = [];
    for (const el of root.querySelectorAll("*")) {
      if (/^(STYLE|SCRIPT)$/.test(el.tagName) || el.classList.contains("ui-icon")) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      const a = parseAlpha(getComputedStyle(el).backgroundColor);
      if (a >= 0.98) opaque.push(`${el.tagName}#${el.id}.${el.className}`);
    }
    return {
      opaque,
      targetClassAlpha: document.querySelector("#funcLeftContent .targetClass")
        ? parseAlpha(getComputedStyle(document.querySelector("#funcLeftContent .targetClass")).backgroundColor)
        : null,
      valCellBg: document.querySelector(".tstContent") ? getComputedStyle(document.querySelector(".tstContent")).backgroundColor : null,
      fuContentBg: document.getElementById("fu-content-test") ? getComputedStyle(document.getElementById("fu-content-test")).backgroundColor : null,
      headerCellEff: effOpacityOf(document.querySelector("#funcContent td.ui-panelgrid-cell.ui-widget-header")),
      taEff: effOpacityOf(document.getElementById("ta-answer")),
      frWrapEff: effOpacityOf(document.getElementById("fr-wrapper-test") || document.getElementById("qa-fr-inner")),
      frToolbarEff: effOpacityOf(document.getElementById("fr-toolbar-test")),
      fuBarEff: effOpacityOf(document.getElementById("fu-bar-test")),
      fuBarColor: document.getElementById("fu-bar-test") ? getComputedStyle(document.getElementById("fu-bar-test")).color : null,
      frElColor: document.getElementById("fr-element-test") ? getComputedStyle(document.getElementById("fr-element-test")).color : null,
      qaThBg: document.getElementById("qa-th-test") ? getComputedStyle(document.getElementById("qa-th-test")).backgroundColor : null,
      qaTdBg: document.getElementById("qa-td-test") ? getComputedStyle(document.getElementById("qa-td-test")).backgroundColor : null,
      ctgrBg: document.getElementById("ctgr-panel-test") ? getComputedStyle(document.getElementById("ctgr-panel-test")).backgroundColor : null,
      qaRadioEff: effOpacityOf(document.getElementById("qa-radio-test")),
      qaChkEff: effOpacityOf(document.getElementById("qa-chk-test")),
      qaTaEff: effOpacityOf(document.getElementById("qa-ta-test")),
      qaSubmitEff: effOpacityOf(document.getElementById("qa-submit-btn")),
      ctgrTitleEff: effOpacityOf(document.getElementById("ctgr-title-test"))
    };
  });

  for (const mode of ["light", "dark"]) {
    await storageSet({
      "unipa.settings": {
        ...(await storageGet("unipa.settings")),
        themeMode: mode
      }
    });

    await page.goto(assignUrl);
    await page.waitForFunction((m) => document.documentElement.dataset.unipaThemeMode === m && document.documentElement.dataset.unipaCustomBg === "true", mode, { timeout: 10000 });
    await page.waitForTimeout(150);
    const assignRes = await measureOpacity();
    assert.deepEqual(assignRes.opaque, [], `課題提出[${mode}]に不透明要素が残らないこと`);
    assert.ok(assignRes.targetClassAlpha < 0.85, `課題提出[${mode}]の選択科目が半透明になること: ${assignRes.targetClassAlpha}`);
    assert.equal(assignRes.valCellBg, "rgba(0, 0, 0, 0)", `課題提出[${mode}]の表値セルが透過されること`);
    assert.equal(assignRes.fuContentBg, "rgba(0, 0, 0, 0)", `課題提出[${mode}]のFileUpload本文が透過されること`);
    assert.ok(assignRes.headerCellEff < 0.88 && assignRes.taEff < 0.88 && assignRes.frWrapEff < 0.88 && assignRes.frToolbarEff < 0.88 && assignRes.fuBarEff < 0.88,
      `課題提出[${mode}]の合成不透明度が0.88未満であること: ${JSON.stringify(assignRes)}`);
    if (mode === "light") assert.equal(assignRes.fuBarColor, "rgb(26, 26, 28)", "ライト時のFileUploadバー文字色が黒系に保護されること");
    if (mode === "dark") assert.equal(assignRes.frElColor, "rgb(228, 226, 233)", "ダーク時のFroala本文文字色が明色に保護されること");

    await page.goto(questUrl);
    await page.waitForFunction((m) => document.documentElement.dataset.unipaThemeMode === m && document.documentElement.dataset.unipaCustomBg === "true", mode, { timeout: 10000 });
    await page.waitForTimeout(150);
    const questRes = await measureOpacity();
    assert.deepEqual(questRes.opaque, [], `アンケート回答[${mode}]に不透明要素が残らないこと`);
    assert.equal(questRes.qaThBg, "rgba(0, 0, 0, 0)", `アンケート回答[${mode}]のthが透過されること`);
    assert.equal(questRes.qaTdBg, "rgba(0, 0, 0, 0)", `アンケート回答[${mode}]の設問tdが透過されること`);
    assert.equal(questRes.ctgrBg, "rgba(0, 0, 0, 0)", `アンケート一覧[${mode}]のカテゴリパネルが透過されること`);
    assert.ok(questRes.qaRadioEff < 0.90 && questRes.qaChkEff < 0.90 && questRes.qaTaEff < 0.90 && questRes.qaSubmitEff < 0.90 && questRes.ctgrTitleEff < 0.90,
      `アンケート回答[${mode}]の合成不透明度が0.90未満であること: ${JSON.stringify(questRes)}`);

    const afterAjaxBodyReplace = await page.evaluate(async () => {
      const clone = document.body.cloneNode(true);
      clone.querySelector("#unipa-custom-bg-layer")?.remove();
      document.body.replaceWith(clone);
      await new Promise((resolve) => queueMicrotask(resolve));
      const bgImg = document.querySelector("#unipa-custom-bg-layer .unipa-custom-bg-image");
      return {
        hasLayer: Boolean(document.getElementById("unipa-custom-bg-layer")),
        hasBgImage: Boolean(bgImg && bgImg.style.backgroundImage.includes("data:image/"))
      };
    });
    assert.equal(afterAjaxBodyReplace.hasLayer, true, `JSF Ajax body置換後[${mode}]も背景レイヤーが即座に復元されること`);
    assert.equal(afterAjaxBodyReplace.hasBgImage, true, `JSF Ajax body置換後[${mode}]も背景画像が維持されること`);
  }
});

test("認証なし版（全機能開放）: ライセンス未保存でもカスタムカラー・背景画像・ダッシュボードが常時有効でPro認証UIが非表示であること", async (t) => {
  const savedSettings = await storageGet("unipa.settings");
  const savedBg = await storageGet("unipa.custom.bg-image");
  const savedLicense = await storageGet("ksmappyon.license.state");
  const TEST_BG_DATA_URL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

  t.after(async () => {
    await storageSet({
      "unipa.settings": savedSettings || {},
      "ksmappyon.license.state": savedLicense || E2E_PRO_LICENSE
    });
    if (savedBg) await storageSet({ "unipa.custom.bg-image": savedBg });
    else await storageRemove("unipa.custom.bg-image");
  });

  // ライセンス情報削除済み＋カスタムカラー・背景画像・ダッシュボードON
  await storageRemove("ksmappyon.license.state");
  await storageSet({
    "unipa.settings": {
      ...(savedSettings || {}),
      extensionEnabled: true,
      dashboardEnabled: true,
      customThemeEnabled: true,
      customThemeBg: "#f3f6f1",
      customThemeSurface: "#ffffff",
      customThemeText: "#1c261d",
      customThemeAccent: "#2f6f4e",
      customBgEnabled: true,
      customBgAutoThemeEnabled: false
    },
    "unipa.custom.bg-image": TEST_BG_DATA_URL
  });

  const portal = await openFakePortal();
  t.after(async () => { await portal.close().catch(() => {}); });
  await portal.locator("#unipa-learning-dashboard").waitFor({ timeout: 15000 });

  const portalState = await portal.evaluate(() => ({
    extActive: document.documentElement.classList.contains("unipa-ext-active"),
    customTheme: document.documentElement.dataset.unipaCustomTheme || null,
    customBg: document.documentElement.dataset.unipaCustomBg || null,
    hasBgLayer: Boolean(document.getElementById("unipa-custom-bg-layer")),
    hasDashboard: Boolean(document.getElementById("unipa-learning-dashboard")),
    hasTeaser: Boolean(document.getElementById("unipa-dashboard-pro-teaser")),
    hasPreviewBar: Boolean(document.getElementById("unipa-pro-preview-bar")),
    hasDateBadges: Boolean(document.getElementById("unipa-portal-date-badges"))
  }));
  assert.equal(portalState.extActive, true);
  assert.equal(portalState.customTheme, "true", "認証なし版ではカスタムカラーが常時適用されること");
  assert.equal(portalState.customBg, "true", "認証なし版では背景画像が常時適用されること");
  assert.equal(portalState.hasBgLayer, true, "認証なし版では背景レイヤーが生成されること");
  assert.equal(portalState.hasDashboard, true, "認証なし版では学習ダッシュボードが常時表示されること");
  assert.equal(portalState.hasTeaser, false, "認証なし版ではProティーザーが表示されないこと");
  assert.equal(portalState.hasPreviewBar, false, "認証なし版ではプレビューバーが表示されないこと");
  assert.equal(portalState.hasDateBadges, true);

  // ポップアップでも認証UI・Proバッジ・プレビューバーが非表示であること
  const popup = await context.newPage();
  t.after(async () => { await popup.close().catch(() => {}); });
  await popup.setViewportSize({ width: 420, height: 640 });
  await popup.goto(`chrome-extension://${extensionId}/src/popup/popup.html`);
  await popup.waitForSelector("#dashboardEnabled", { timeout: 10000 });
  await popup.waitForTimeout(300);

  const popupState = await popup.evaluate(() => ({
    quickBarHidden: document.getElementById("quickLicenseBar")?.hidden,
    licenseHidden: document.getElementById("licenseSection")?.hidden,
    buyLinkHidden: document.getElementById("quickLicensePurchaseLink")?.hidden,
    popupCustomThemeOnOpen: document.body.dataset.unipaCustomTheme || null,
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    visibleProPills: Array.from(document.querySelectorAll(".pro-pill[data-pro-badge]")).filter((n) => !n.hidden).length,
    visiblePreviewBars: Array.from(document.querySelectorAll(".pro-inline-bar[data-pro-feature]")).filter((n) => !n.hidden).length
  }));
  assert.equal(popupState.quickBarHidden, true, "認証なし版では簡単認証枠が非表示であること");
  assert.equal(popupState.licenseHidden, true, "認証なし版ではライセンス管理セクションが非表示であること");
  assert.equal(popupState.buyLinkHidden, true, "認証なし版では購入リンクが非表示であること");
  assert.equal(popupState.popupCustomThemeOnOpen, "true", "認証なし版では設定画面にもカスタムカラーが反映されること");
  assert.equal(popupState.visibleProPills, 0, "認証なし版ではProバッジが表示されないこと");
  assert.equal(popupState.visiblePreviewBars, 0, "認証なし版ではProプレビューバーが表示されないこと");
  assert.ok(popupState.scrollWidth <= popupState.clientWidth, `横スクロールしないこと: ${popupState.scrollWidth} > ${popupState.clientWidth}`);
});

test("テスト画面コピペ解除: 選択・copy・paste・cut・contextmenu・selectstart禁止を解除しOFF時は元に戻す", async (t) => {
  const saved = await storageGet("unipa.settings");
  t.after(async () => { await storageSet({ "unipa.settings": saved || {} }); });

  await storageSet({
    "unipa.settings": {
      ...(saved || {}),
      extensionEnabled: true,
      allowTestCopyPasteEnabled: true
    }
  });
  const page = await openFakePortal({ url: FAKE_TEST_COPY_URL });
  t.after(async () => { await page.close().catch(() => {}); });
  await page.waitForFunction(() => document.documentElement.dataset.unipaAllowTestCopy === "true", null, { timeout: 10000 });

  const enabledRes = await page.evaluate(() => {
    const q = document.getElementById("e2e-test-question");
    const area = document.getElementById("e2e-test-textarea");
    const fire = (target, name) => {
      const ev = new Event(name, { bubbles: true, cancelable: true });
      target.dispatchEvent(ev);
      return ev.defaultPrevented;
    };
    window.stopCopyPasteCut?.();
    return {
      userSelect: getComputedStyle(q).userSelect,
      hasOnCopy: q.hasAttribute("oncopy"),
      hasOnPaste: area.hasAttribute("onpaste"),
      preventedCopy: fire(q, "copy"),
      preventedPaste: fire(area, "paste"),
      preventedCut: fire(area, "cut"),
      preventedSelectStart: fire(q, "selectstart"),
      preventedContextMenu: fire(q, "contextmenu")
    };
  });
  assert.equal(enabledRes.userSelect, "text", "テスト設問の user-select が text に解除されていること");
  assert.equal(enabledRes.hasOnCopy, false, "oncopy 属性が除去されていること");
  assert.equal(enabledRes.hasOnPaste, false, "onpaste 属性が除去されていること");
  assert.equal(enabledRes.preventedCopy, false, "copy イベントが阻止されないこと");
  assert.equal(enabledRes.preventedPaste, false, "paste イベントが阻止されないこと");
  assert.equal(enabledRes.preventedCut, false, "cut イベントが阻止されないこと");
  assert.equal(enabledRes.preventedSelectStart, false, "selectstart イベントが阻止されないこと");
  assert.equal(enabledRes.preventedContextMenu, false, "contextmenu イベントが阻止されないこと");

  // 設定 OFF にすると即座に制限状態へ戻る
  await storageSet({
    "unipa.settings": {
      ...(saved || {}),
      extensionEnabled: true,
      allowTestCopyPasteEnabled: false
    }
  });
  await page.waitForFunction(() => !("unipaAllowTestCopy" in document.documentElement.dataset), null, { timeout: 10000 });
  const offRes = await page.evaluate(() => {
    const ev = new Event("contextmenu", { bubbles: true, cancelable: true });
    document.getElementById("e2e-test-question").dispatchEvent(ev);
    return { preventedContextMenu: ev.defaultPrevented };
  });
  assert.equal(offRes.preventedContextMenu, true, "設定OFF時は元の右クリック制限へ戻ること");
});

test("提出済み課題検索: 公式提出済みタブ・ダッシュボード提出済みタブで課題名・科目・本文検索できフォーカスが維持される", async (t) => {
  const savedSettings = await storageGet("unipa.settings");
  const savedSubmitted = await storageGet("submittedCache");
  const savedDetails = await storageGet("unipa.assignment.details");
  t.after(async () => {
    await storageSet({ "unipa.settings": savedSettings || {} });
    if (savedSubmitted) await storageSet({ submittedCache: savedSubmitted });
    else await storageRemove("submittedCache");
    if (savedDetails) await storageSet({ "unipa.assignment.details": savedDetails });
    else await storageRemove("unipa.assignment.details");
  });

  const nowIso = new Date().toISOString();
  await storageSet({
    "unipa.settings": { ...(savedSettings || {}), extensionEnabled: true, dashboardEnabled: true },
    submittedCache: {
      "assign:1": { id: "assign:1", title: "憲法論レポート課題", lessonName: "憲法論A", date: "2099/11/10 23:59", type: "課題", submittedAt: nowIso },
      "assign:2": { id: "assign:2", title: "経済統計演習シート", lessonName: "統計学入門", date: "2099/11/12 23:59", type: "課題", submittedAt: nowIso }
    },
    "unipa.assignment.details": {
      "assign:1": { id: "assign:1", title: "憲法論レポート課題", lessonName: "憲法論A", detail: "統治機構と表現の自由に関する2000字考察", attachmentNames: ["kadai_outline.pdf"] }
    }
  });

  const portal = await openFakePortal();
  t.after(async () => { await portal.close().catch(() => {}); });
  await portal.evaluate(() => {
    const main = document.querySelector("#portalSchedule2");
    const support = document.createElement("div");
    support.id = "portalSupport";
    support.innerHTML = `<div class="ui-tabs"><ul class="ui-tabs-nav"><li class="ui-state-active"><a href="#tab-imp">重要</a></li></ul><div class="ui-tabs-panels"><div id="tab-imp" class="ui-tabs-panel"><ul class="ui-datalist-data"></ul></div></div></div>`;
    if (main?.parentElement) main.parentElement.insertBefore(support, main);
    else document.body.insertBefore(support, document.body.firstChild);
  });
  await portal.locator("#unipa-ext-tab-submitted-li a").waitFor({ timeout: 10000 });
  await portal.locator("#unipa-ext-tab-submitted-li a").click();
  await portal.locator("#unipa-official-submitted-search").waitFor({ timeout: 10000 });

  // 本文キーワード「表現の自由」で絞り込み＋フォーカス維持確認
  await portal.locator("#unipa-official-submitted-search").focus();
  await portal.locator("#unipa-official-submitted-search").fill("表現の自由");
  const officialRes = await portal.evaluate(() => ({
    activeId: document.activeElement?.id || "",
    text: document.querySelector("#unipa-ext-tab-submitted .unipa-submitted-results")?.textContent || "",
    count: document.querySelector("#unipa-ext-tab-submitted .unipa-submitted-search__count")?.textContent || ""
  }));
  assert.equal(officialRes.activeId, "unipa-official-submitted-search", "入力中に公式提出済み検索欄のフォーカスが外れないこと");
  assert.equal(officialRes.count, "1/2件");
  assert.ok(officialRes.text.includes("憲法論レポート課題") && !officialRes.text.includes("経済統計演習シート"), "詳細本文キーワードで正しく絞り込まれること");

  // ダッシュボード「提出・回答済み」タブでも検索可能
  await portal.locator("#unipa-tab-submitted").click();
  await portal.locator("#unipa-dashboard-submitted-search").waitFor({ timeout: 10000 });
  await portal.locator("#unipa-dashboard-submitted-search").fill("統計");
  const dashRes = await portal.evaluate(() => ({
    count: document.querySelector("#unipa-learning-dashboard .unipa-submitted-search__count")?.textContent || "",
    titles: Array.from(document.querySelectorAll("#unipa-learning-dashboard .unipa-task-card__title")).map((n) => n.textContent.trim())
  }));
  assert.equal(dashRes.count, "1/2件");
  assert.deepEqual(dashRes.titles, ["経済統計演習シート"]);
});

test("機能一覧HTMLと初回インストール設定ボタンハイライト: features.html導線・検索・スポットライト表示と1回限り解除", async (t) => {
  const savedSpotlight = await storageGet("ksmappyon.install.spotlight");
  const savedSettings = await storageGet("unipa.settings");
  t.after(async () => {
    await storageSet({ "unipa.settings": savedSettings || {} });
    if (savedSpotlight) await storageSet({ "ksmappyon.install.spotlight": savedSpotlight });
    else await storageRemove("ksmappyon.install.spotlight");
  });

  // 1) ポップアップ「機能一覧」ボタンから features.html が開き、認証なし版ではプランフィルタ非表示＆キーワード検索が動作する
  const popup = await context.newPage();
  t.after(async () => { await popup.close().catch(() => {}); });
  await popup.setViewportSize({ width: 420, height: 640 });
  await popup.goto(`chrome-extension://${extensionId}/src/popup/popup.html`);
  await popup.waitForSelector("#openFeaturesButton", { timeout: 10000 });

  const featuresTabPromise = context.waitForEvent("page", { timeout: 10000 });
  await popup.locator("#openFeaturesButton").click();
  const featuresPage = await featuresTabPromise;
  t.after(async () => { await featuresPage.close().catch(() => {}); });
  const featuresErrors = [];
  featuresPage.on("pageerror", (e) => featuresErrors.push(e.message));
  await featuresPage.waitForLoadState("domcontentloaded");
  assert.ok(featuresPage.url().includes("src/features/features.html"), "機能一覧HTMLが開くこと");
  await featuresPage.locator("#featuresCatalog .feature-card").first().waitFor({ timeout: 10000 });
  const featuresFreeUi = await featuresPage.evaluate(() => ({
    tierHidden: Boolean(document.getElementById("featuresTierFilter")?.hidden),
    badgeCount: document.querySelectorAll("#featuresCatalog .feature-badge").length,
    leadText: document.getElementById("featuresLead")?.textContent || ""
  }));
  assert.equal(featuresFreeUi.tierHidden, true, "認証なし版では無料/Proプランフィルタが非表示であること");
  assert.equal(featuresFreeUi.badgeCount, 0, "認証なし版ではPro/無料バッジが付かないこと");
  assert.equal(featuresFreeUi.leadText.includes("Pro"), false, "認証なし版ではリード文にPro表記が含まれないこと");
  await featuresPage.locator("#featuresSearchInput").fill("コピペ");
  const searchCount = await featuresPage.locator("#featuresCatalog .feature-card").count();
  assert.ok(searchCount >= 1, "キーワード検索で該当機能が絞り込まれること");
  assert.deepEqual(featuresErrors, [], "機能一覧HTMLでスクリプトエラーが出ないこと");

  // 2) 初回インストール状態（pending: true）で右上の pyon 設定ボタンだけがハイライトされ、OK 後は二度と出ない
  await storageSet({
    "unipa.settings": { ...(savedSettings || {}), extensionEnabled: true, showHeaderActionButtons: true },
    "ksmappyon.install.spotlight": { pending: true, installedAt: new Date().toISOString() }
  });
  const portal = await openFakePortal({ url: FAKE_REAL_LAYOUT_URL });
  t.after(async () => { await portal.close().catch(() => {}); });
  await portal.locator("#unipa-settings-spotlight").waitFor({ timeout: 10000 });

  const spotState = await portal.evaluate(() => ({
    targetMarked: document.getElementById("unipa-ksmappyon-settings-button")?.classList.contains("unipa-install-spotlight-target"),
    popoverText: document.querySelector("#unipa-settings-spotlight .unipa-settings-spotlight__popover")?.textContent || "",
    hasOldTour: Boolean(document.getElementById("unipa-onboarding-guide") || document.getElementById("unipa-onboarding-tour"))
  }));
  assert.equal(spotState.targetMarked, true, "右上設定ボタンにハイライトクラスが付いていること");
  assert.ok(spotState.popoverText.includes("k-smappyon の設定はここから開けます"));
  assert.equal(spotState.hasOldTour, false, "廃止された1分ツアー等は出ないこと");

  // ページスクロールで案内カードが自動で閉じ、コンテンツを覆い続けないこと
  await portal.evaluate(() => {
    const spacer = document.createElement("div");
    spacer.style.height = "2000px";
    document.body.append(spacer);
    window.scrollTo(0, 600);
  });
  await portal.waitForFunction(() => !document.getElementById("unipa-settings-spotlight"), null, { timeout: 5000 });
  const dismissedRec = await storageGet("ksmappyon.install.spotlight");
  assert.equal(dismissedRec?.pending, false, "スクロール後の自動解除で pending: false が記録されること");

  await portal.reload({ waitUntil: "domcontentloaded" });
  await portal.waitForTimeout(500);
  assert.equal(await portal.locator("#unipa-settings-spotlight").count(), 0, "リロード後は再表示されないこと");
});

test("更新通知表示中は自動課題検索が同時発火せず、ホーム画面の / キーでも課題検索が誤起動しない", async (t) => {
  const savedSettings = await storageGet("unipa.settings");
  const savedNotice = await storageGet("ksmappyon.update.notice");
  const savedWizard = await storageGet("unipa.update.wizard");
  t.after(async () => {
    await storageSet({ "unipa.settings": savedSettings || {} });
    if (savedNotice) await storageSet({ "ksmappyon.update.notice": savedNotice });
    else await storageRemove("ksmappyon.update.notice");
    if (savedWizard) await storageSet({ "unipa.update.wizard": savedWizard });
    else await storageRemove("unipa.update.wizard");
  });

  await storageRemove("unipa.update.wizard");
  await storageSet({
    "unipa.settings": {
      ...(savedSettings || {}),
      extensionEnabled: true,
      dashboardEnabled: true,
      autoQuestionnaireRefreshMode: "browser-start"
    },
    "ksmappyon.update.notice": { version: "0.0" }
  });

  const portal = await openFakePortal();
  t.after(async () => { await portal.close().catch(() => {}); });
  await portal.locator("#unipa-update-notice").waitFor({ timeout: 10000 });
  await portal.waitForTimeout(700);

  const duringNotice = await portal.evaluate(() => ({
    hasNotice: Boolean(document.getElementById("unipa-update-notice")),
    hasWizard: Boolean(document.getElementById("unipa-update-wizard")),
    wizardActiveFlag: sessionStorage.getItem("unipa.update.wizard.active")
  }));
  assert.equal(duringNotice.hasNotice, true, "更新案内モーダルが表示されること");
  assert.equal(duringNotice.hasWizard, false, "更新案内と同時に課題検索ウィザードが自動起動しないこと");
  assert.equal(duringNotice.wizardActiveFlag, null, "sessionStorageの巡回フラグも立っていないこと");

  // 更新案内を閉じた状態で検索欄の無いホーム画面で '/' を押しても課題検索が起動しないこと
  await portal.locator("#unipa-update-notice .unipa-update-notice__button--ghost").click();
  await portal.locator("#unipa-update-notice").waitFor({ state: "detached", timeout: 5000 });
  await portal.keyboard.press("/");
  await portal.waitForTimeout(400);
  assert.equal(await portal.locator("#unipa-update-wizard").count(), 0, "検索欄のないホーム画面で / キーを押しても課題検索が起動しないこと");
});

test("重要タブの表示切替と履修授業の掲示タブ: 非表示時は自動切替、授業掲示のみ表示・公式リンク起動・ゴミ箱・ダーク配色・設定連動が機能する", async (t) => {
  const savedSettings = await storageGet("unipa.settings");
  const savedHidden = await storageGet("unipa.hidden.portal-items");
  const savedBulletins = await storageGet("unipa.lesson.bulletins");
  const savedEnrolled = await storageGet("unipa.enrolled.courses");
  t.after(async () => {
    await storageSet({ "unipa.settings": savedSettings || {} });
    if (savedHidden) await storageSet({ "unipa.hidden.portal-items": savedHidden });
    else await storageRemove("unipa.hidden.portal-items");
    if (savedBulletins) await storageSet({ "unipa.lesson.bulletins": savedBulletins });
    else await storageRemove("unipa.lesson.bulletins");
    if (savedEnrolled) await storageSet({ "unipa.enrolled.courses": savedEnrolled });
    else await storageRemove("unipa.enrolled.courses");
  });

  await storageRemove("unipa.hidden.portal-items");
  await storageRemove("unipa.lesson.bulletins");
  await storageRemove("unipa.enrolled.courses");
  await storageSet({
    "unipa.settings": {
      ...(savedSettings || {}),
      extensionEnabled: true,
      dashboardEnabled: true,
      showImportantTab: true,
      showLegacyDeadlinePanel: false,
      portalConsolidationEnabled: false,
      courseColorCodingEnabled: true,
      themeMode: "dark"
    }
  });

  const testUrl = "https://ksmapy.kokugakuin.ac.jp/__e2e__/important-lesson-bulletins";
  const handler = (route) => route.fulfill({
    status: 200,
    contentType: "text/html; charset=utf-8",
    body: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>K-SMAPY ホーム</title></head><body>
      <div id="headerForm"></div>
      <div id="mainWrapBottomPortal">
        <div id="portalSupport">
          <div class="ui-tabs ui-widget">
            <ul class="ui-tabs-nav ui-widget-header">
              <li id="official-imp-tab-li" class="ui-state-default ui-tabs-selected ui-state-active"><a href="#tab-imp">重要</a></li>
              <li id="official-dl-tab-li" class="ui-state-default"><a href="#tab-dl">期限あり</a></li>
            </ul>
            <div class="ui-tabs-panels">
              <div id="tab-imp" class="ui-tabs-panel">
                <ul class="ui-datalist-data">
                  <li id="imp-row-course-match" class="ui-datalist-item"><span><span class="signPortal signPortalKeiji">掲示</span><span class="textDate">2099/11/09</span><a class="textTitle" href="#opened-course" onclick="window.__openedLinks.push('course'); return false;">補講日程の連絡</a><span class="textFrom">[経済学入門]</span></span></li>
                  <li id="imp-row-teacher-match" class="ui-datalist-item"><span><span class="signPortal signPortalKeiji">掲示</span><span class="textDate">2099/11/08</span><a class="textTitle" href="#opened-teacher" onclick="window.__openedLinks.push('teacher'); return false;">台風に伴うオンデマンド変更</a><span class="textFrom">[佐藤　花子]</span></span></li>
                  <li id="imp-row-office" class="ui-datalist-item"><span><span class="signPortal signPortalKeiji">掲示</span><span class="textDate">2099/11/10</span><a class="textTitle" href="#opened-office">定期試験の全学案内</a><span class="textFrom">[教学事務部 教務課]</span></span></li>
                  <li id="imp-row-other-course" class="ui-datalist-item"><span><span class="signPortal signPortalKeiji">掲示</span><span class="textDate">2099/11/10</span><a class="textTitle" href="#opened-other">他科目の教室変更</a><span class="textFrom">[量子力学特論]</span></span></li>
                  <li id="imp-row-task" class="ui-datalist-item"><span><span class="signPortal signPortalKadai">課題</span><span class="textDate">2099/11/12</span><a class="textTitle" href="#opened-task">レポート提出課題</a><span class="textFrom">[憲法論A]</span></span></li>
                </ul>
              </div>
              <div id="tab-dl" class="ui-tabs-panel ui-helper-hidden"><ul class="ui-datalist-data"></ul></div>
            </div>
          </div>
        </div>
        <div id="portalCont">
          <div id="portalDate"><p><span class="dateDisp">2099/11/09(月)</span></p></div>
          <div id="portalLessonList">
            <ul class="ui-datalist-data">
              <li class="ui-datalist-item"><div class="lessonArea"><div class="lessonMain"><p class="lessonTitle">憲法論A</p><div class="lessonDetail"><a href="#">佐藤 花子</a></div><div class="lessonKeijiArea"><p><span class="signPortal signPortalKeiji">掲示</span><span class="textDate">2099/11/07</span><a class="textTitle" href="#opened-card" onclick="window.__openedLinks.push('card'); return false;">第4回講義の配布資料について</a></p></div></div></div></li>
              <li class="ui-datalist-item"><div class="lessonArea"><div class="lessonMain"><p class="lessonTitle">経済学入門</p><div class="lessonDetail"><a href="#">鈴木 次郎</a></div></div></div></li>
            </ul>
          </div>
        </div>
      </div>
      <script>window.__openedLinks = [];</script>
    </body></html>`
  });
  await context.route(testUrl, handler);
  t.after(async () => { await context.unroute(testUrl, handler).catch(() => {}); });

  const page = await context.newPage();
  t.after(async () => { await page.close().catch(() => {}); });
  await page.goto(testUrl);
  await page.waitForSelector("#unipa-ext-tab-lesson-bulletins-li a", { timeout: 10000 });

  // 1) 履修授業の掲示タブ: 授業掲示3件のみ表示され、検索欄は存在せず、教務課・未履修・課題が混入しないこと
  await page.locator("#unipa-ext-tab-lesson-bulletins-li a").click();
  await page.waitForSelector("#unipa-ext-tab-lesson-bulletins .unipa-hidden-official-row", { timeout: 10000 });
  const tabData = await page.evaluate(() => {
    const panel = document.getElementById("unipa-ext-tab-lesson-bulletins");
    const rows = Array.from(panel?.querySelectorAll(".unipa-hidden-official-row") || []);
    return {
      tabLabel: document.getElementById("unipa-ext-tab-lesson-bulletins-li")?.textContent?.trim(),
      titles: rows.map((r) => r.querySelector(".unipa-hidden-title")?.textContent?.trim()),
      accentSet: rows.every((r) => Boolean(r.style.getPropertyValue("--unipa-lesson-accent"))),
      darkBg: getComputedStyle(panel).backgroundColor,
      impHidden: document.getElementById("official-imp-tab-li")?.classList.contains("unipa-user-hidden"),
      searchInputCount: panel?.querySelectorAll("input, .unipa-submitted-search").length || 0
    };
  });
  assert.equal(tabData.tabLabel, "履修授業の掲示 (3)");
  assert.deepEqual(tabData.titles, [
    "補講日程の連絡",
    "台風に伴うオンデマンド変更",
    "第4回講義の配布資料について"
  ], "履修授業の掲示3件のみが日付降順で表示され、教務課・未履修・課題は含まれないこと");
  assert.equal(tabData.accentSet, true, "科目アクセントカラーが付与されること");
  assert.notEqual(tabData.darkBg, "rgb(255, 255, 255)", "ダークモード時に背景色が白のままにならないこと");
  assert.equal(tabData.impHidden, false, "showImportantTab=true時は重要タブが表示されること");
  assert.equal(tabData.searchInputCount, 0, "履修授業の掲示タブに検索欄が表示されないこと");

  // 1b) 拡張タブの aria-controls と ArrowRight キーボード移動を確認
  const lessonTabControls = await page.locator("#unipa-ext-tab-lesson-bulletins-li").getAttribute("aria-controls");
  assert.equal(lessonTabControls, "unipa-ext-tab-lesson-bulletins", "拡張タブに aria-controls が設定されること");
  await page.locator("#unipa-ext-tab-lesson-bulletins-li a").focus();
  await page.keyboard.press("ArrowRight");
  const movedTabId = await page.evaluate(() => document.activeElement?.closest?.("li[role='tab']")?.id || "");
  assert.notEqual(movedTabId, "unipa-ext-tab-lesson-bulletins-li", "ArrowRight で次のタブへフォーカスが移動すること");
  assert.ok(movedTabId.length > 0, "移動先が role=tab 要素であること");

  // 3) 重要タブを非表示にすると重要タブ・パネルが隠れ、自動で「履修授業の掲示」タブへ切り替わること
  await storageSet({
    "unipa.settings": {
      ...(savedSettings || {}),
      extensionEnabled: true,
      dashboardEnabled: true,
      showImportantTab: false,
      showLegacyDeadlinePanel: false,
      portalConsolidationEnabled: false,
      themeMode: "dark"
    }
  });
  // 別タブ（テストや公式）ではなく自然復帰状態を検証するため再読込で確認
  await page.reload();
  await page.waitForSelector("#unipa-ext-tab-lesson-bulletins", { timeout: 10000 });
  await page.waitForFunction(() => document.getElementById("official-imp-tab-li")?.classList.contains("unipa-user-hidden"), null, { timeout: 10000 });

  const hiddenState = await page.evaluate(() => ({
    impLiHidden: document.getElementById("official-imp-tab-li")?.classList.contains("unipa-user-hidden"),
    impPanelHidden: document.getElementById("tab-imp")?.classList.contains("unipa-user-hidden"),
    impLiDisplay: getComputedStyle(document.getElementById("official-imp-tab-li")).display,
    lessonLiActive: document.getElementById("unipa-ext-tab-lesson-bulletins-li")?.classList.contains("ui-state-active"),
    lessonPanelDisplay: getComputedStyle(document.getElementById("unipa-ext-tab-lesson-bulletins")).display
  }));
  assert.equal(hiddenState.impLiHidden, true, "showImportantTab=falseで重要タブ見出しが隠れること");
  assert.equal(hiddenState.impPanelHidden, true, "showImportantTab=falseで重要パネルが隠れること");
  assert.equal(hiddenState.impLiDisplay, "none");
  assert.equal(hiddenState.lessonLiActive, true, "公式タブ非表示時に自動で履修授業の掲示タブが選択されること");
  assert.equal(hiddenState.lessonPanelDisplay, "block", "履修授業の掲示パネルが表示されること");

  // 4) 重要タブ非表示中でも履修授業の掲示行クリックで裏の公式掲示リンクが発火すること
  await page.locator("#unipa-ext-tab-lesson-bulletins .unipa-hidden-title").first().click();
  await page.waitForFunction(() => (window.__openedLinks || []).includes("course"), null, { timeout: 5000 });

  // 5) ゴミ箱ボタンで非表示→非表示タブの元に戻すで復活すること
  await page.locator("#unipa-ext-tab-lesson-bulletins .unipa-trash-btn").first().click();
  await page.waitForFunction(() => (document.getElementById("unipa-ext-tab-lesson-bulletins-li")?.textContent || "").includes("(2)"), null, { timeout: 5000 });
  await page.locator("#unipa-ext-tab-hidden-li a").click();
  await page.waitForSelector("#unipa-ext-tab-hidden .unipa-restore-btn", { timeout: 5000 });
  await page.locator("#unipa-ext-tab-hidden .unipa-restore-btn").first().click();
  await page.waitForFunction(() => (document.getElementById("unipa-ext-tab-lesson-bulletins-li")?.textContent || "").includes("(3)"), null, { timeout: 5000 });

  // 6) showImportantTab=true へ戻すと重要タブとパネルが表示復帰すること
  await storageSet({
    "unipa.settings": {
      ...(savedSettings || {}),
      extensionEnabled: true,
      dashboardEnabled: true,
      showImportantTab: true,
      showLegacyDeadlinePanel: false,
      themeMode: "dark"
    }
  });
  await page.waitForFunction(() => !document.getElementById("official-imp-tab-li")?.classList.contains("unipa-user-hidden"), null, { timeout: 10000 });

  // 7) ポップアップ設定: 「重要タブを隠す」ON時に重要タブ統合が依存無効化されること
  const popup = await context.newPage();
  t.after(async () => { await popup.close().catch(() => {}); });
  await popup.goto(`chrome-extension://${extensionId}/src/popup/popup.html`);
  await popup.waitForSelector("#tab-behavior", { timeout: 10000 });
  await popup.locator("#tab-behavior").click();
  await popup.waitForSelector("#showImportantTab", { timeout: 10000 });
  assert.equal(await popup.locator("#showImportantTab").isChecked(), false);
  await popup.locator("#showImportantTab").check();
  await popup.waitForFunction(() => document.getElementById("portalConsolidationEnabled")?.disabled === true, null, { timeout: 5000 });
});

test("ホーム上部全タブ個別切替: 期限あり・履修授業の掲示・テスト・提出済み・非表示・ショートカットの個別ON/OFFと全非表示時の空白整理", async (t) => {
  const savedSettings = await storageGet("unipa.settings");
  const savedTests = await storageGet("unipa.test.entries");
  t.after(async () => {
    await storageSet({ "unipa.settings": savedSettings || {} });
    if (savedTests) await storageSet({ "unipa.test.entries": savedTests });
    else await storageRemove("unipa.test.entries");
  });

  await storageSet({
    "unipa.test.entries": {
      entries: [{ id: "t-vis-1", type: "テスト", title: "確認小テスト", lessonName: "経済学入門", date: "2099/12/20", status: "unsubmitted", source: "profile-test" }],
      fetchedAt: new Date().toISOString(),
      source: "profile-tests"
    },
    "unipa.settings": {
      ...(savedSettings || {}),
      extensionEnabled: true,
      dashboardEnabled: true,
      showImportantTab: true,
      showLegacyDeadlinePanel: true,
      showLessonBulletinTab: true,
      showTestsTab: true,
      showSubmittedTab: true,
      showHiddenTab: true,
      showPortalShortcutTabs: true
    }
  });

  const testUrl = "https://ksmapy.kokugakuin.ac.jp/__e2e__/portal-tabs-visibility";
  const handler = (route) => route.fulfill({
    status: 200,
    contentType: "text/html; charset=utf-8",
    body: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>K-SMAPY ホーム</title></head><body>
      <div id="headerForm"></div>
      <div id="mainWrapBottomPortal">
        <div id="portalSupport">
          <div class="ui-tabs ui-widget">
            <ul class="ui-tabs-nav ui-widget-header">
              <li id="vis-imp-li" class="ui-state-default ui-tabs-selected ui-state-active"><a href="#vis-imp-panel">重要</a></li>
              <li id="vis-dl-li" class="ui-state-default"><a href="#vis-dl-panel">期限あり</a></li>
            </ul>
            <div class="ui-tabs-panels">
              <div id="vis-imp-panel" class="ui-tabs-panel"><ul class="ui-datalist-data"><li class="ui-datalist-item"><span><span class="signPortal signPortalKeiji">掲示</span><a class="textTitle" href="#">重要案内</a></span></li></ul></div>
              <div id="vis-dl-panel" class="ui-tabs-panel ui-helper-hidden"><ul class="ui-datalist-data"></ul></div>
            </div>
          </div>
        </div>
        <div id="portalCont"><div id="portalDate"><p><span class="dateDisp">2099/11/09(月)</span></p></div></div>
      </div>
    </body></html>`
  });
  await context.route(testUrl, handler);
  t.after(async () => { await context.unroute(testUrl, handler).catch(() => {}); });

  const page = await context.newPage();
  t.after(async () => { await page.close().catch(() => {}); });
  await page.goto(testUrl);
  await page.waitForSelector("#unipa-ext-tab-lesson-bulletins-li", { timeout: 10000 });
  await page.waitForSelector("#unipa-ext-tab-tests-li", { timeout: 10000 });
  await page.waitForSelector("#unipa-portal-shortcut-bulletin", { timeout: 10000 });

  // 1) 期限あり・履修授業の掲示・テスト・非表示・ショートカットを個別OFFにし、重要と提出済みのみ残す
  await storageSet({
    "unipa.settings": {
      ...(savedSettings || {}),
      extensionEnabled: true,
      dashboardEnabled: true,
      showImportantTab: true,
      showLegacyDeadlinePanel: false,
      showLessonBulletinTab: false,
      showTestsTab: false,
      showSubmittedTab: true,
      showHiddenTab: false,
      showPortalShortcutTabs: false
    }
  });
  await page.waitForFunction(() => (
    document.getElementById("vis-dl-li")?.classList.contains("unipa-user-hidden") &&
    !document.getElementById("unipa-ext-tab-lesson-bulletins-li") &&
    !document.getElementById("unipa-ext-tab-tests-li") &&
    Boolean(document.getElementById("unipa-ext-tab-submitted-li")) &&
    !document.getElementById("unipa-ext-tab-hidden-li") &&
    document.querySelectorAll('#portalSupport li[data-unipa-extension="portal-nav-shortcut"]').length === 0
  ), null, { timeout: 10000 });

  // 2) さらに重要タブもOFFにすると、残った「提出済み」タブへ自動切替されること
  await storageSet({
    "unipa.settings": {
      ...(savedSettings || {}),
      extensionEnabled: true,
      dashboardEnabled: true,
      showImportantTab: false,
      showLegacyDeadlinePanel: false,
      showLessonBulletinTab: false,
      showTestsTab: false,
      showSubmittedTab: true,
      showHiddenTab: false,
      showPortalShortcutTabs: false
    }
  });
  await page.waitForFunction(() => (
    document.getElementById("vis-imp-li")?.classList.contains("unipa-user-hidden") &&
    document.getElementById("unipa-ext-tab-submitted-li")?.classList.contains("ui-state-active") &&
    getComputedStyle(document.getElementById("unipa-ext-tab-submitted")).display === "block"
  ), null, { timeout: 10000 });

  // 3) 全6タブOFF + ショートカットON時は .ui-tabs-panels が隠れ、ショートカットバーのみ残ること
  await storageSet({
    "unipa.settings": {
      ...(savedSettings || {}),
      extensionEnabled: true,
      dashboardEnabled: true,
      showImportantTab: false,
      showLegacyDeadlinePanel: false,
      showLessonBulletinTab: false,
      showTestsTab: false,
      showSubmittedTab: false,
      showHiddenTab: false,
      showPortalShortcutTabs: true
    }
  });
  await page.waitForFunction(() => {
    const panelsWrap = document.querySelector("#portalSupport .ui-tabs-panels");
    const support = document.getElementById("portalSupport");
    return Boolean(
      panelsWrap?.classList.contains("unipa-user-hidden") &&
      !support?.classList.contains("unipa-user-hidden") &&
      document.querySelectorAll('#portalSupport li[data-unipa-extension="portal-nav-shortcut"]').length === 3
    );
  }, null, { timeout: 10000 });

  // 4) 全6タブOFF + ショートカットOFF時は #portalSupport 自体が隠れ、1つ戻すと復帰すること
  await storageSet({
    "unipa.settings": {
      ...(savedSettings || {}),
      extensionEnabled: true,
      dashboardEnabled: true,
      showImportantTab: false,
      showLegacyDeadlinePanel: false,
      showLessonBulletinTab: false,
      showTestsTab: false,
      showSubmittedTab: false,
      showHiddenTab: false,
      showPortalShortcutTabs: false
    }
  });
  await page.waitForFunction(() => {
    const support = document.getElementById("portalSupport");
    return Boolean(support?.classList.contains("unipa-user-hidden") && getComputedStyle(support).display === "none");
  }, null, { timeout: 10000 });

  await storageSet({
    "unipa.settings": {
      ...(savedSettings || {}),
      extensionEnabled: true,
      dashboardEnabled: true,
      showImportantTab: false,
      showLegacyDeadlinePanel: true,
      showLessonBulletinTab: false,
      showTestsTab: false,
      showSubmittedTab: false,
      showHiddenTab: false,
      showPortalShortcutTabs: false
    }
  });
  await page.waitForFunction(() => {
    const support = document.getElementById("portalSupport");
    const dlLi = document.getElementById("vis-dl-li");
    return Boolean(
      !support?.classList.contains("unipa-user-hidden") &&
      !dlLi?.classList.contains("unipa-user-hidden") &&
      getComputedStyle(document.getElementById("vis-dl-panel")).display === "block"
    );
  }, null, { timeout: 10000 });

  // 5) ポップアップ設定に全7トグルが表示・操作できること
  const popup = await context.newPage();
  t.after(async () => { await popup.close().catch(() => {}); });
  await popup.goto(`chrome-extension://${extensionId}/src/popup/popup.html`);
  await popup.locator("#tab-behavior").click();
  await popup.waitForSelector("#group-portal-tabs", { timeout: 10000 });
  const popupChecks = await popup.evaluate(() => {
    const ids = [
      "showImportantTab",
      "showLegacyDeadlinePanel",
      "showLessonBulletinTab",
      "showTestsTab",
      "showSubmittedTab",
      "showHiddenTab",
      "showPortalShortcutTabs"
    ];
    return ids.map((id) => {
      const el = document.getElementById(id);
      return { id, count: document.querySelectorAll(`#${id}`).length, visible: Boolean(el && getComputedStyle(el.closest("label")).display !== "none") };
    });
  });
  assert.equal(popupChecks.every((c) => c.count === 1 && c.visible), true, "全7タブトグルがポップアップに重複なく表示されること");
});

test("履修授業の掲示 E2E: 【第n回】複数件・空textTitle+a・パネル空化後の再描画復帰が機能する", async (t) => {
  const savedSettings = await storageGet("unipa.settings");
  const savedBulletins = await storageGet("unipa.lesson.bulletins");
  const savedEnrolled = await storageGet("unipa.enrolled.courses");
  t.after(async () => {
    await storageSet({ "unipa.settings": savedSettings || {} });
    if (savedBulletins) await storageSet({ "unipa.lesson.bulletins": savedBulletins });
    else await storageRemove("unipa.lesson.bulletins");
    if (savedEnrolled) await storageSet({ "unipa.enrolled.courses": savedEnrolled });
    else await storageRemove("unipa.enrolled.courses");
  });

  await storageRemove("unipa.lesson.bulletins");
  await storageRemove("unipa.enrolled.courses");
  await storageSet({
    "unipa.settings": {
      ...(savedSettings || {}),
      extensionEnabled: true,
      dashboardEnabled: true,
      showImportantTab: true,
      showLessonBulletinTab: true
    }
  });

  const testUrl = "https://ksmapy.kokugakuin.ac.jp/__e2e__/lesson-bulletin-regression";
  const handler = (route) => route.fulfill({
    status: 200,
    contentType: "text/html; charset=utf-8",
    body: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>K-SMAPY ホーム</title></head><body>
      <div id="headerForm"></div>
      <div id="mainWrapBottomPortal">
        <div id="portalSupport">
          <div class="ui-tabs ui-widget">
            <ul class="ui-tabs-nav ui-widget-header">
              <li class="ui-state-default ui-tabs-selected ui-state-active"><a href="#tab-imp">重要</a></li>
            </ul>
            <div class="ui-tabs-panels">
              <div id="tab-imp" class="ui-tabs-panel">
                <ul class="ui-datalist-data">
                  <li class="ui-datalist-item"><span><span class="signPortal signPortalKeiji">掲示</span><span class="textDate">2099/11/09</span><a class="textTitle" href="#">緊急連絡</a><span class="textFrom">[林 茂]</span></span></li>
                </ul>
              </div>
            </div>
          </div>
        </div>
        <div id="portalCont">
          <div id="portalDate"><p><span class="dateDisp">2099/11/09(月)</span></p></div>
          <div id="portalSchedule2">
            <ul class="ui-datalist-data"><li class="ui-datalist-item"><div class="lessonArea"><div class="lessonMain"><p class="lessonTitle">統計学基礎</p></div></div></li></ul>
          </div>
          <div id="portalLessonList">
            <ul class="ui-datalist-data">
              <li class="ui-datalist-item"><div class="lessonArea"><div class="lessonMain"><p class="lessonTitle">統計学基礎</p><div class="lessonDetail"><a href="#">林 茂</a></div><div class="lessonKeijiArea">
                <p><span class="signPortal signPortalKeiji">掲示</span><span class="textDate">2099/11/08</span><a class="textTitle" href="#">【第1回】講義資料</a></p>
                <p><span class="signPortal signPortalKeiji">掲示</span><span class="textDate">2099/11/08</span><a class="textTitle" href="#">【第2回】講義資料</a></p>
                <p><span class="signPortal signPortalCourse">コース</span><span class="textDate">2099/03/31</span><a class="textTitle" href="#">コース教材のお知らせ</a></p>
                <p><span class="signPortal signPortalKeiji">掲示</span><span class="textDate">2099/11/05</span><span class="textTitle"></span><a href="#">空textTitle救済連絡</a></p>
              </div></div></div></li>
            </ul>
          </div>
        </div>
      </div>
    </body></html>`
  });
  await context.route(testUrl, handler);
  t.after(async () => { await context.unroute(testUrl, handler).catch(() => {}); });

  const page = await context.newPage();
  t.after(async () => { await page.close().catch(() => {}); });
  await page.goto(testUrl);
  await page.waitForSelector("#unipa-ext-tab-lesson-bulletins-li a", { timeout: 10000 });
  await page.locator("#unipa-ext-tab-lesson-bulletins-li a").click();
  await page.waitForSelector("#unipa-ext-tab-lesson-bulletins .unipa-hidden-official-row", { timeout: 10000 });

  const initial = await page.evaluate(() => ({
    label: document.getElementById("unipa-ext-tab-lesson-bulletins-li")?.textContent?.trim(),
    titles: Array.from(document.querySelectorAll("#unipa-ext-tab-lesson-bulletins .unipa-hidden-title")).map((el) => el.textContent?.trim()),
    searchCount: document.querySelectorAll("#unipa-ext-tab-lesson-bulletins input").length
  }));
  assert.equal(initial.label, "履修授業の掲示 (4)");
  assert.equal(initial.titles.includes("【第1回】講義資料"), true);
  assert.equal(initial.titles.includes("【第2回】講義資料"), true);
  assert.equal(initial.titles.includes("コース教材のお知らせ"), false, "コース教材は掲示タブに出さないこと");
  assert.equal(initial.titles.includes("空textTitle救済連絡"), true);
  assert.equal(initial.titles.includes("緊急連絡"), true, "2文字教員名の一致も表示されること");
  assert.equal(initial.searchCount, 0);

  // 講義名は掲示名のすぐ右側 (同一行・近接) に表示されること
  const lessonGeo = await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll("#unipa-ext-tab-lesson-bulletins .unipa-ext-official-row"));
    const row = rows.find((r) => (r.textContent || "").includes("【第1回】講義資料"));
    const title = row?.querySelector(".unipa-hidden-title");
    const from = row?.querySelector(".unipa-hidden-from");
    if (!title || !from) return null;
    const t = title.getBoundingClientRect();
    const f = from.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(title);
    const textRect = range.getBoundingClientRect();
    return {
      fromText: from.textContent.trim(),
      gap: Math.round(f.left - textRect.right),
      sameLine: Math.abs(f.top - t.top) < 4
    };
  });
  assert.equal(lessonGeo?.fromText, "[統計学基礎]", "履修掲示行に取得した講義名が表示されること");
  assert.equal(lessonGeo?.sameLine, true, "講義名が掲示名と同一行にあること");
  assert.ok(lessonGeo && lessonGeo.gap <= 12, `講義名が掲示名のすぐ右側にあること (gap=${lessonGeo?.gap}px)`);

  // 外部要因でパネル中身が空になってもシグネチャ一致で空固定せず再描画で復旧すること
  await page.evaluate(() => {
    const panel = document.getElementById("unipa-ext-tab-lesson-bulletins");
    if (panel) panel.textContent = "";
    const li = document.createElement("li");
    li.className = "ui-datalist-item";
    li.innerHTML = '<span><span class="signPortal signPortalKeiji">掲示</span><span class="textDate">2099/11/10</span><a class="textTitle" href="#">追加通知</a><span class="textFrom">[林 茂]</span></span>';
    document.querySelector("#tab-imp ul.ui-datalist-data")?.appendChild(li);
  });
  await page.waitForFunction(() => document.querySelectorAll("#unipa-ext-tab-lesson-bulletins .unipa-hidden-title").length === 5, null, { timeout: 10000 });
});

test("履修授業の掲示 本番HAR形式: 既読後も消えないこと・確認済掲示の維持・公式タブとの双方向非表示と復元", async (t) => {
  const savedSettings = await storageGet("unipa.settings");
  const savedHidden = await storageGet("unipa.hidden.portal-items");
  const savedBulletins = await storageGet("unipa.lesson.bulletins");
  const savedEnrolled = await storageGet("unipa.enrolled.courses");
  t.after(async () => {
    await storageSet({ "unipa.settings": savedSettings || {} });
    if (savedHidden) await storageSet({ "unipa.hidden.portal-items": savedHidden });
    else await storageRemove("unipa.hidden.portal-items");
    if (savedBulletins) await storageSet({ "unipa.lesson.bulletins": savedBulletins });
    else await storageRemove("unipa.lesson.bulletins");
    if (savedEnrolled) await storageSet({ "unipa.enrolled.courses": savedEnrolled });
    else await storageRemove("unipa.enrolled.courses");
  });

  await storageRemove("unipa.hidden.portal-items");
  await storageRemove("unipa.lesson.bulletins");
  await storageRemove("unipa.enrolled.courses");
  await storageSet({
    "unipa.settings": {
      ...(savedSettings || {}),
      extensionEnabled: true,
      dashboardEnabled: true,
      showImportantTab: true,
      showLessonBulletinTab: true,
      showHiddenTab: true
    }
  });

  let serveAfterRead = false;
  const testUrl = "https://ksmapy.kokugakuin.ac.jp/__e2e__/lesson-bulletin-read-and-hide-sync";
  const handler = (route) => route.fulfill({
    status: 200,
    contentType: "text/html; charset=utf-8",
    body: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>K-SMAPY ホーム</title></head><body>
      <div id="headerForm"></div>
      <div id="mainWrapBottomPortal">
        <div id="portalSupport">
          <div class="ui-tabs ui-widget">
            <ul class="ui-tabs-nav ui-widget-header">
              <li class="ui-state-default ui-tabs-selected ui-state-active"><a href="#tab-imp">重要</a></li>
            </ul>
            <div class="ui-tabs-panels">
              <div id="tab-imp" class="ui-tabs-panel">
                <ul class="ui-datalist-data">
                  ${serveAfterRead ? "" : '<li id="imp-read-drop" class="ui-datalist-item"><span><span class="signPortal signPortalKeiji signPortalLetterSpace">掲示</span><span class="textDate">2099/10/01</span><a class="ui-commandlink ui-widget textTitle" href="#read" onclick="window.__clickCount=(window.__clickCount||0)+1; return false;">一度見たら消える公式掲示</a><span class="textFrom">[ 佐藤 花子 ]</span></span></li>'}
                </ul>
              </div>
            </div>
          </div>
        </div>
        <div id="portalCont">
          <div id="portalDate"><p><span class="dateDisp">2099/11/09(月)</span></p></div>
          <div id="portalLessonList">
            <ul class="ui-datalist-data">
              <li class="ui-datalist-item"><div class="lessonArea"><div class="lessonMain"><p class="lessonTitle">憲法論A 【火曜2限】(1042)</p><div class="lessonDetail"><a href="#">佐藤 花子</a></div><div class="lessonKeijiArea">
                <p id="ll-row-unread"><span class="signPortal signPortalKeiji signPortalLetterSpace">掲示</span><span class="textDate">2099/11/08</span><a class="ui-commandlink ui-widget textTitle" href="#">未読授業掲示</a><span class="textFrom">[</span><span class="textFrom">佐藤 花子</span><span class="textFrom">]</span></p>
                <p id="ll-row-confirmed"><span class="signPortal signPortalKeiji signPortalLetterSpace">掲示</span><span class="textDate">2099/11/06</span><a class="ui-commandlink ui-widget" href="#">既読連絡</a><span class="textFrom">[佐藤 花子]</span><span class="sign">確認済</span></p>
                <p id="ll-row-course"><span class="signPortal signPortalCourse">コース</span><span class="textDate">2099/11/05</span><a class="ui-commandlink ui-widget textTitle" href="#">【第1回】教材公開のお知らせ</a><span class="textFrom">[佐藤 花子]</span></p>
              </div></div></div></li>
            </ul>
          </div>
        </div>
      </div>
    </body></html>`
  });
  await context.route(testUrl, handler);
  t.after(async () => { await context.unroute(testUrl, handler).catch(() => {}); });

  const page = await context.newPage();
  t.after(async () => { await page.close().catch(() => {}); });
  await page.goto(testUrl);
  await page.waitForSelector("#unipa-ext-tab-lesson-bulletins-li a", { timeout: 10000 });
  await page.locator("#unipa-ext-tab-lesson-bulletins-li a").click();
  await page.waitForSelector("#unipa-ext-tab-lesson-bulletins .unipa-hidden-official-row", { timeout: 10000 });

  // 1) コース教材を除いた純粋な掲示3件が取得され、「確認済」付きの掲示も公式タブで非表示にならないこと
  const initialState = await page.evaluate(() => ({
    tabLabel: document.getElementById("unipa-ext-tab-lesson-bulletins-li")?.textContent?.trim(),
    confirmedHidden: document.getElementById("ll-row-confirmed")?.classList.contains("unipa-completed-hidden"),
    titles: Array.from(document.querySelectorAll("#unipa-ext-tab-lesson-bulletins .unipa-hidden-title")).map((n) => n.textContent?.trim()),
    searchCount: document.querySelectorAll("#unipa-ext-tab-lesson-bulletins input").length
  }));
  assert.equal(initialState.tabLabel, "履修授業の掲示 (3)", "コースを除き本番HAR形式の未読・既読・確認済・重要タブ掲示3件がすべて取得されること");
  assert.equal(initialState.titles.includes("【第1回】教材公開のお知らせ"), false, "コース教材は掲示タブに含まれないこと");
  assert.equal(initialState.confirmedHidden, false, "「確認済」付き掲示でも公式欄で完了非表示にならないこと");
  assert.equal(initialState.searchCount, 0, "検索欄が存在しないこと");

  // 2) 掲示を複数回閲覧し、次画面で公式欄から既読削除されても「履修授業の掲示」タブから消えないこと
  await page.locator("#unipa-ext-tab-lesson-bulletins .unipa-hidden-title", { hasText: "一度見たら消える公式掲示" }).click();
  await page.locator("#unipa-ext-tab-lesson-bulletins .unipa-hidden-title", { hasText: "一度見たら消える公式掲示" }).click();
  serveAfterRead = true;
  await page.reload();
  await page.waitForSelector("#unipa-ext-tab-lesson-bulletins-li a", { timeout: 10000 });
  await page.locator("#unipa-ext-tab-lesson-bulletins-li a").click();
  await page.waitForSelector("#unipa-ext-tab-lesson-bulletins .unipa-hidden-official-row", { timeout: 10000 });
  const afterReadTitles = await page.evaluate(() =>
    Array.from(document.querySelectorAll("#unipa-ext-tab-lesson-bulletins .unipa-hidden-title")).map((n) => n.textContent?.trim())
  );
  assert.equal(afterReadTitles.includes("一度見たら消える公式掲示"), true, "何度見ても・公式欄から消えても履修授業の掲示に残り続けること");

  // 3) 公式「履修授業」タブのゴミ箱で非表示にすると、「履修授業の掲示」タブからも即座に消えること
  await page.locator("#ll-row-confirmed .unipa-trash-btn").click();
  await page.waitForFunction(() => {
    const label = document.getElementById("unipa-ext-tab-lesson-bulletins-li")?.textContent || "";
    const titles = Array.from(document.querySelectorAll("#unipa-ext-tab-lesson-bulletins .unipa-hidden-title")).map((n) => n.textContent?.trim());
    return label.includes("(2)") && !titles.includes("既読連絡");
  }, null, { timeout: 10000 });

  // 4) 「履修授業の掲示」タブのゴミ箱で非表示にすると、公式「履修授業」タブ側からも即座に消えること
  const unreadRow = page.locator("#unipa-ext-tab-lesson-bulletins .unipa-hidden-official-row", { hasText: "未読授業掲示" });
  await unreadRow.locator(".unipa-trash-btn").click();
  await page.waitForFunction(() => document.getElementById("ll-row-unread")?.classList.contains("unipa-user-hidden") === true, null, { timeout: 10000 });

  // リロード後も公式側・拡張側どちらも非表示のまま維持されること
  await page.reload();
  await page.waitForSelector("#unipa-ext-tab-lesson-bulletins-li a", { timeout: 10000 });
  const afterReloadHidden = await page.evaluate(() => ({
    llConfirmedHidden: document.getElementById("ll-row-confirmed")?.classList.contains("unipa-user-hidden"),
    llUnreadHidden: document.getElementById("ll-row-unread")?.classList.contains("unipa-user-hidden"),
    tabLabel: document.getElementById("unipa-ext-tab-lesson-bulletins-li")?.textContent?.trim()
  }));
  assert.equal(afterReloadHidden.llConfirmedHidden, true);
  assert.equal(afterReloadHidden.llUnreadHidden, true);
  assert.equal(afterReloadHidden.tabLabel, "履修授業の掲示 (1)");

  // 5) 非表示タブから「元に戻す」と公式側・履修授業の掲示側の両方へ復帰すること
  await page.locator("#unipa-ext-tab-hidden-li a").click();
  await page.waitForSelector("#unipa-ext-tab-hidden .unipa-restore-btn", { timeout: 5000 });
  await page.locator("#unipa-ext-tab-hidden .unipa-restore-btn").first().click();
  await page.waitForFunction(() => (document.getElementById("unipa-ext-tab-lesson-bulletins-li")?.textContent || "").includes("(2)"), null, { timeout: 10000 });
});

test("既存ユーザー自動認証（E2Eブラウザ実環境）: 検知関数とlegacy_autoレコードが実ページで正しく機能する", async (t) => {
  const savedLicense = await storageGet("ksmappyon.license.state");
  t.after(async () => {
    if (savedLicense) await storageSet({ "ksmappyon.license.state": savedLicense });
    else await storageRemove("ksmappyon.license.state");
  });

  const popup = await context.newPage();
  t.after(async () => { await popup.close().catch(() => {}); });
  await popup.goto(`chrome-extension://${extensionId}/src/popup/popup.html`);
  await popup.waitForSelector("#dashboardEnabled", { timeout: 10000 });

  const evalResult = await popup.evaluate(() => {
    const lic = globalThis.UnipaExt?.license;
    if (!lic) return { ok: false, reason: "no-license-module" };
    const proConfig = {
      provider: "booth_worker",
      boothVerifyEndpoint: "https://example.workers.dev/verify",
      proFeatures: ["custom_theme", "custom_bg", "dashboard"],
      cacheGraceMs: 7 * 24 * 60 * 60 * 1000,
      legacyCutoffAt: "2026-12-07T20:00:00+09:00"
    };
    const legacy = lic.detectLegacyExistingUser(
      { "ksmappyon.install.spotlight": { installedAt: "2026-12-01T00:00:00+09:00" } },
      { config: proConfig }
    );
    const fresh = lic.detectLegacyExistingUser(
      {},
      { installDetails: { reason: "install" }, config: proConfig }
    );
    const autoRec = lic.createLegacyAutoLicenseRecord({
      now: Date.parse("2026-12-07T21:00:00+09:00"),
      reason: legacy.reason
    });
    const activeAfter30d = lic.isProActive(
      autoRec,
      Date.parse("2027-01-10T00:00:00+09:00"),
      proConfig
    );
    return {
      ok: true,
      legacy,
      fresh,
      isLegacyAuto: lic.isLegacyAutoRecord(autoRec),
      activeAfter30d
    };
  });

  assert.equal(evalResult.ok, true);
  assert.equal(evalResult.legacy.eligible, true);
  assert.equal(evalResult.legacy.reason, "before-cutoff-date");
  assert.equal(evalResult.fresh.eligible, false);
  assert.equal(evalResult.fresh.reason, "new-install");
  assert.equal(evalResult.isLegacyAuto, true);
  assert.equal(evalResult.activeAfter30d, true);
});

test("DADSデザイン・文言統一: ライト配色・角丸・2重フォーカスリング・略語廃止が全画面に適用される", async (t) => {
  const savedSettings = await storageGet("unipa.settings");
  const savedNotice = await storageGet("ksmappyon.update.notice");
  t.after(async () => {
    await storageSet({ "unipa.settings": savedSettings || {} });
    if (savedNotice) await storageSet({ "ksmappyon.update.notice": savedNotice });
    else await storageRemove("ksmappyon.update.notice");
  });
  await storageSet({
    "unipa.settings": {
      extensionEnabled: true,
      themeMode: "light"
    }
  });
  await storageSet({ "ksmappyon.update.notice": { version: "2.2" } });

  // 1) ポータル内の DADS トークンとライト2重フォーカスリング
  const portal = await openFakePortal();
  t.after(async () => { await portal.close().catch(() => {}); });
  await portal.focus("#e2e-button");
  await portal.keyboard.press("Tab");
  const portalLook = await portal.evaluate(() => {
    const htmlStyle = getComputedStyle(document.documentElement);
    const primaryBtn = document.getElementById("e2e-button-primary");
    const active = document.activeElement;
    const activeCs = active ? getComputedStyle(active) : null;
    return {
      primaryVar: htmlStyle.getPropertyValue("--unipa-primary").trim(),
      focusRingVar: htmlStyle.getPropertyValue("--unipa-focus-ring").trim(),
      focusGapVar: htmlStyle.getPropertyValue("--unipa-focus-gap").trim(),
      primaryBtnBg: primaryBtn ? getComputedStyle(primaryBtn).backgroundColor : "",
      primaryBtnRadius: primaryBtn ? getComputedStyle(primaryBtn).borderTopLeftRadius : "",
      hasFocusVisible: Boolean(active && active.matches(":focus-visible")),
      outlineColor: activeCs?.outlineColor || "",
      outlineWidth: activeCs?.outlineWidth || "",
      boxShadow: activeCs?.boxShadow || ""
    };
  });
  assert.equal(portalLook.primaryVar, "#0017c1");
  assert.equal(portalLook.focusRingVar, "#000000");
  assert.equal(portalLook.focusGapVar, "#ffd43d");
  assert.equal(portalLook.primaryBtnBg, "rgb(0, 23, 193)");
  assert.equal(portalLook.primaryBtnRadius, "8px");
  assert.equal(portalLook.hasFocusVisible, true);
  assert.equal(portalLook.outlineColor, "rgb(0, 0, 0)");
  assert.equal(portalLook.outlineWidth, "4px");
  assert.notEqual(portalLook.boxShadow, "none");
  await portal.close();

  // 2) welcome.html (DADS 12pxカード・8pxプライマリボタン)
  // 前バージョン記録が無い状態で開き、不明時の表示を確認する
  await storageRemove("ksmappyon.update.notice");
  const welcome = await context.newPage();
  t.after(async () => { await welcome.close().catch(() => {}); });
  await welcome.goto(`chrome-extension://${extensionId}/src/welcome/welcome.html?mode=update`);
  await welcome.waitForFunction(() => document.body.dataset.unipaThemeMode === "light", null, { timeout: 10000 });
  const welcomeLook = await welcome.evaluate(() => {
    const card = document.querySelector(".welcome-card");
    const btn = document.getElementById("openSettingsAfterUpdateButton");
    return {
      bg: getComputedStyle(document.body).backgroundColor,
      cardRadius: card ? getComputedStyle(card).borderTopLeftRadius : "",
      btnBg: btn ? getComputedStyle(btn).backgroundColor : "",
      btnRadius: btn ? getComputedStyle(btn).borderTopLeftRadius : "",
      btnText: btn?.textContent?.trim() || "",
      prevVersionText: document.getElementById("previousVersion")?.textContent || "",
      prevVersionHidden: Boolean(document.getElementById("previousVersion")?.hidden),
      versionArrowHidden: (() => { const el = document.getElementById("previousVersion")?.nextElementSibling; return Boolean(el?.hidden); })()
    };
  });
  assert.equal(welcomeLook.prevVersionText, "", "前バージョン不明時は汎用文言を表示しないこと");
  assert.equal(welcomeLook.prevVersionHidden, true, "前バージョン不明時は前バージョン表示を隠すこと");
  assert.equal(welcomeLook.versionArrowHidden, true, "前バージョン不明時は矢印を隠すこと");
  assert.equal(welcomeLook.bg, "rgb(242, 242, 242)");
  assert.equal(welcomeLook.cardRadius, "12px");
  assert.equal(welcomeLook.btnBg, "rgb(0, 23, 193)");
  assert.equal(welcomeLook.btnRadius, "8px");
  assert.equal(welcomeLook.btnText, "設定画面を開く");
  await welcome.close();

  // 3) features.html (日本語ラベル・角丸統一・略語廃止)
  const features = await context.newPage();
  t.after(async () => { await features.close().catch(() => {}); });
  await features.goto(`chrome-extension://${extensionId}/src/features/features.html`);
  await features.waitForSelector(".features-chip", { timeout: 10000 });
  const featuresLook = await features.evaluate(() => {
    const search = document.getElementById("featuresSearchInput");
    const chip = document.querySelector(".features-chip");
    const badge = document.querySelector(".feature-badge");
    const text = document.body?.textContent || "";
    return {
      eyebrow: document.querySelector(".eyebrow")?.textContent?.trim() || "",
      searchRadius: search ? getComputedStyle(search).borderTopLeftRadius : "",
      chipRadius: chip ? getComputedStyle(chip).borderTopLeftRadius : "",
      badgeRadius: badge ? getComputedStyle(badge).borderTopLeftRadius : "",
      descTextWrap: (() => { const d = document.querySelector(".feature-card__desc"); return d ? getComputedStyle(d).textWrap : ""; })(),
      hasAbbr: /一括DL|起案/.test(text)
    };
  });
  assert.equal(featuresLook.eyebrow, "機能ガイド");
  assert.equal(featuresLook.searchRadius, "8px");
  assert.equal(featuresLook.chipRadius, "8px");
  if (featuresLook.badgeRadius) assert.equal(featuresLook.badgeRadius, "6px");
  assert.equal(featuresLook.hasAbbr, false, "機能一覧に古い略語（一括DL・起案）が残っていないこと");
  assert.equal(featuresLook.descTextWrap, "pretty", "機能カード説明文が孤字改行を避ける text-wrap: pretty であること");
  await features.close();
});

test("popup: 変更済みの設定のみ表示フィルタ・AND検索・0件エンプティステート・420px幅はみ出し無し", async (t) => {
  const saved = await storageGet("unipa.settings");
  t.after(async () => { await storageSet({ "unipa.settings": saved || {} }); });
  await storageSet({ "unipa.settings": {} });

  const popup = await context.newPage();
  t.after(async () => { await popup.close().catch(() => {}); });
  await popup.setViewportSize({ width: 420, height: 720 });
  await popup.goto(`chrome-extension://${extensionId}/src/popup/popup.html`);
  await popup.waitForSelector("#modifiedOnlyButton", { timeout: 10000 });
  await popup.waitForFunction(() => document.body.dataset.unipaThemeMode !== undefined, null, { timeout: 10000 });

  // 1) 初期状態（変更 0件）と 420px はみ出し無し確認
  const initialState = await popup.evaluate(() => ({
    btnText: document.getElementById("modifiedOnlyButton")?.textContent?.trim() || "",
    overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth
  }));
  assert.equal(initialState.btnText, "変更済みのみ（0）");
  assert.equal(initialState.overflowX, false, "420px ポップアップ幅で横スクロールが発生しないこと");

  // 2) 0件状態で「変更済みのみ」を押すと空状態と解除ボタンが出る
  await popup.click("#modifiedOnlyButton");
  const emptyState = await popup.evaluate(() => ({
    pressed: document.getElementById("modifiedOnlyButton")?.getAttribute("aria-pressed"),
    emptyHidden: document.getElementById("settingsFilterEmpty")?.hidden,
    emptyText: document.getElementById("settingsFilterEmptyText")?.textContent?.trim() || ""
  }));
  assert.equal(emptyState.pressed, "true");
  assert.equal(emptyState.emptyHidden, false);
  assert.ok(emptyState.emptyText.includes("変更された設定"), `0件案内が不適切: ${emptyState.emptyText}`);

  // 3) フィルターを解除し、2つの設定を変更する
  await popup.click("#clearSettingsFilterButton");
  await popup.waitForFunction(() => document.getElementById("settingsFilterEmpty")?.hidden === true, null, { timeout: 5000 });

  await popup.locator('#panel-today details:has(#themeMode) > summary').click();
  await popup.selectOption("#themeMode", "dark");
  await popup.evaluate(() => {
    const cb = document.getElementById("monospaceFontEnabled");
    if (cb && !cb.checked) cb.click();
  });
  await popup.waitForFunction(
    () => (document.getElementById("modifiedOnlyButton")?.textContent || "").includes("（2）"),
    null,
    { timeout: 10000 }
  );

  // 4) 「変更済みのみ」ON で 2項目だけ表示され、「変更済み」バッジが付くこと
  await popup.click("#modifiedOnlyButton");
  const filteredTwo = await popup.evaluate(() => {
    const visibleIds = Array.from(document.querySelectorAll("main .toggle-row, main .field-row"))
      .filter((row) => !row.hidden && !row.closest("details")?.hidden && !row.closest("[data-popup-panel]")?.hidden)
      .map((row) => row.querySelector("input[id], select[id]")?.id)
      .filter(Boolean);
    const modifiedBadges = document.querySelectorAll("main .modified-badge").length;
    return {
      visibleIds,
      modifiedBadges,
      emptyHidden: document.getElementById("settingsFilterEmpty")?.hidden,
      overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth
    };
  });
  assert.deepEqual(filteredTwo.visibleIds.sort(), ["monospaceFontEnabled", "themeMode"]);
  assert.equal(filteredTwo.modifiedBadges, 2);
  assert.equal(filteredTwo.emptyHidden, true);
  assert.equal(filteredTwo.overflowX, false);

  // 5) キーワード検索「等幅」との AND 条件で monospaceFontEnabled のみに絞られること
  await popup.fill("#settingsSearchInput", "等幅");
  const andFiltered = await popup.evaluate(() => {
    return Array.from(document.querySelectorAll("main .toggle-row, main .field-row"))
      .filter((row) => !row.hidden && !row.closest("details")?.hidden && !row.closest("[data-popup-panel]")?.hidden)
      .map((row) => row.querySelector("input[id], select[id]")?.id)
      .filter(Boolean);
  });
  assert.deepEqual(andFiltered, ["monospaceFontEnabled"]);

  // 6) 「絞り込みを解除」で通常画面に戻ること
  await popup.fill("#settingsSearchInput", "該当しないキーワードXYZ");
  await popup.waitForFunction(() => document.getElementById("settingsFilterEmpty")?.hidden === false, null, { timeout: 5000 });
  await popup.click("#clearSettingsFilterButton");
  const afterClear = await popup.evaluate(() => ({
    pressed: document.getElementById("modifiedOnlyButton")?.getAttribute("aria-pressed"),
    query: document.getElementById("settingsSearchInput")?.value || "",
    emptyHidden: document.getElementById("settingsFilterEmpty")?.hidden
  }));
  assert.equal(afterClear.pressed, "false");
  assert.equal(afterClear.query, "");
  assert.equal(afterClear.emptyHidden, true);
  await popup.close();
});

test("popup: 標準表示項目の既定ON統一・トグル構造正常性・420px全展開時はみ出し無し", async (t) => {
  const saved = await storageGet("unipa.settings");
  t.after(async () => { await storageSet({ "unipa.settings": saved || {} }); });

  const defaultOnIds = [
    "showLessonBulletinTab", "showTestsTab", "showSubmittedTab", "showHiddenTab", "showPortalShortcutTabs"
  ];
  const defaultOffVanillaIds = [
    "showAssignmentButton", "showMaterialsButton", "showSyllabusButton", "showClassProfileButton",
    "showTestButton", "showQuestionnaireButton", "showLearningStatusButton", "showQuestionAnswerButton",
    "showProjectButton", "showCourseLearningButton", "showCourseEvaluationAnswerButton",
    "showCourseEvaluationResultsButton", "showClickerButton",
    "showImportantTab", "showLegacyDeadlinePanel",
    "showTopMenuContainer", "showTopMenuCommon", "showTopMenuAcademic",
    "showTopMenuRegistration", "showTopMenuAttendance", "showTopMenuCareer",
    "showHeaderActionButtons", "showMyScheduleAdd", "showLessonMemo",
    "hideMonthScheduleTabEnabled", "portalCleanupEnabled", "hideFooterEnabled", "hideHeaderPersonalInfo"
  ];

  for (const mode of ["light", "dark"]) {
    await storageSet({ "unipa.settings": { themeMode: mode } });
    const popup = await context.newPage();
    t.after(async () => { await popup.close().catch(() => {}); });
    await popup.setViewportSize({ width: 420, height: 720 });
    await popup.goto(`chrome-extension://${extensionId}/src/popup/popup.html`);
    await popup.waitForFunction((m) => document.body.dataset.unipaThemeMode === m, mode, { timeout: 10000 });

    const check = await popup.evaluate(({ onIds, offIds }) => {
      const boxes = Array.from(document.querySelectorAll("input[type='checkbox']"));
      const missingRole = boxes.filter((el) => el.getAttribute("role") !== "switch").map((el) => el.id);
      const notDefaultOn = onIds.filter((id) => !document.getElementById(id)?.checked);
      const notDefaultOff = offIds.filter((id) => Boolean(document.getElementById(id)?.checked));

      const masterWrap = document.querySelector(".header-master-toggle");
      const masterInput = masterWrap?.querySelector("input");
      const masterSpan = masterWrap?.querySelector("span");
      const masterWidth = masterWrap ? Math.round(masterWrap.getBoundingClientRect().width) : 0;
      const masterInputPos = masterInput ? getComputedStyle(masterInput).position : "";
      const masterInputWidth = masterInput ? getComputedStyle(masterInput).width : "";
      const masterBeforeContent = masterSpan ? getComputedStyle(masterSpan, "::before").content : "";

      document.querySelectorAll("details.settings-section").forEach((sec) => { sec.open = true; });
      document.querySelectorAll(".nested-settings.is-collapsed").forEach((g) => g.classList.remove("is-collapsed"));
      const tabs = ["today", "tasks", "behavior"];
      const overflows = tabs.map((tabName) => {
        document.querySelector(`[data-popup-tab="${tabName}"]`)?.click();
        return {
          tab: tabName,
          overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth
        };
      });

      const sample = document.getElementById("showLessonBulletinTab");
      const sampleCs = sample ? getComputedStyle(sample) : null;
      const sampleAfter = sample ? getComputedStyle(sample, "::after").content : "";

      const portalSwitch = document.getElementById("portalConsolidationEnabled");
      const offAfter = portalSwitch ? getComputedStyle(portalSwitch, "::after").content : "";
      const switchOffBg = portalSwitch ? getComputedStyle(portalSwitch).backgroundColor : "";
      const switchOnBg = sampleCs?.backgroundColor || "";

      return {
        missingRole,
        notDefaultOn,
        notDefaultOff,
        masterWidth,
        masterInputPos,
        masterInputWidth,
        masterBeforeContent,
        sampleWidth: sampleCs?.width || "",
        sampleHeight: sampleCs?.height || "",
        sampleAfter,
        offAfter,
        switchOffBg,
        switchOnBg,
        overflows
      };
    }, { onIds: defaultOnIds, offIds: defaultOffVanillaIds });

    assert.deepEqual(check.missingRole, [], `[${mode}] 全チェックボックスに role="switch" が付いていること`);
    assert.deepEqual(check.notDefaultOn, [], `[${mode}] 拡張追加5項目が既定ON(checked=true)であること`);
    assert.deepEqual(check.notDefaultOff, [], `[${mode}] バニラ要素28項目がすべて既定OFF(ON=非表示)であること`);
    assert.ok(check.masterWidth >= 40 && check.masterWidth <= 46, `[${mode}] マスタースイッチ幅が正常範囲(40〜46px)であること: ${check.masterWidth}px`);
    assert.equal(check.masterInputPos, "absolute", `[${mode}] マスタースイッチのinputがabsoluteで隠れていること`);
    assert.equal(check.masterInputWidth, "1px", `[${mode}] マスタースイッチのinput幅が1pxであること`);
    assert.equal(check.masterBeforeContent, "none", `[${mode}] マスタースイッチに✓/×疑似要素がないこと`);
    assert.equal(check.sampleWidth, "42px", `[${mode}] 通常スイッチ幅が42pxであること`);
    assert.equal(check.sampleHeight, "24px", `[${mode}] 通常スイッチ高さが24pxであること`);
    assert.equal(check.sampleAfter, "none", `[${mode}] 通常スイッチON時に✓/×疑似要素がないこと`);
    assert.equal(check.offAfter, "none", `[${mode}] 通常スイッチOFF時に✓/×疑似要素がないこと`);
    assert.notEqual(check.switchOffBg, check.switchOnBg, `[${mode}] ON/OFFで明確な色コントラスト差があること`);
    assert.ok(check.overflows.every((x) => !x.overflow), `[${mode}] 420px全展開時に横スクロールしないこと: ${JSON.stringify(check.overflows)}`);
    await popup.close();
  }
});

test("popup: カスタムカラーON時はテーマ色セレクトが無効化され理由が表示される", async (t) => {
  const saved = await storageGet("unipa.settings");
  t.after(async () => { await storageSet({ "unipa.settings": saved || {} }); });
  await storageSet({
    "unipa.settings": {
      ...(saved || {}),
      extensionEnabled: true,
      customThemeEnabled: true,
      customBgEnabled: false
    }
  });
  const popup = await context.newPage();
  t.after(async () => { await popup.close().catch(() => {}); });
  await popup.setViewportSize({ width: 420, height: 760 });
  await popup.goto(`chrome-extension://${extensionId}/src/popup/popup.html`);
  await popup.waitForSelector("#themeMode", { state: "attached", timeout: 10000 });
  const state = await popup.evaluate(() => {
    const sel = document.getElementById("themeMode");
    const row = sel?.closest(".field-row");
    return {
      disabled: sel?.disabled ?? null,
      rowText: (row?.textContent || "").replace(/\s+/g, " ").trim()
    };
  });
  assert.equal(state.disabled, true, "カスタムカラーON時はテーマ色セレクトが無効であること");
  assert.ok(state.rowText.includes("カスタムカラー"), `無効理由が表示されていること: ${state.rowText.slice(0, 80)}`);
});

test("popup全画面: 広いウィンドウで設定シェル幅が上限まで広がる", async (t) => {
  const popup = await context.newPage();
  t.after(async () => { await popup.close().catch(() => {}); });
  await popup.setViewportSize({ width: 1600, height: 900 });
  await popup.goto(`chrome-extension://${extensionId}/src/popup/popup.html?view=full`);
  await popup.waitForFunction(() => document.body.classList.contains("is-full-page"), null, { timeout: 10000 });
  const shellW = await popup.evaluate(() => {
    const shell = document.querySelector(".shell");
    return shell ? Math.round(shell.getBoundingClientRect().width) : 0;
  });
  assert.ok(shellW > 880, `全画面シェルが880px上限を超えて広がること: ${shellW}px`);
});

test("壁紙サイズ超えぼかし補完・マウス直接調整・ダッシュボードリサイズハンドル", async (t) => {
  const prevSettings = await storageGet("unipa.settings");
  const prevBg = await storageGet("unipa.custom.bg-image");
  t.after(async () => {
    await storageSet({ "unipa.settings": prevSettings || {} });
    if (prevBg) await storageSet({ "unipa.custom.bg-image": prevBg });
    else await storageRemove("unipa.custom.bg-image");
  });

  // 1x1 ではなく有効な PNG データ URL を保存
  const sampleBg = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAACXBIWXMAAAsTAAALEwEAmpwYAAAAPklEQVR4nGNgYGBgYGBg+P//PwMDAwMDAwMDw////x8YGP6/f//+PwMDAwMDw////xkYGP6/f//+PwMAAABoGA//4h5O7wAAAABJRU5ErkJggg==";
  await storageSet({
    "unipa.custom.bg-image": sampleBg,
    "unipa.settings": {
      extensionEnabled: true,
      dashboardEnabled: true,
      dashboardSize: "large",
      customBgEnabled: true,
      customBgPositionX: 120,
      customBgPositionY: -20,
      customBgScale: 80
    }
  });

  const portal = await openFakePortal();
  t.after(async () => { await portal.close().catch(() => {}); });
  await portal.waitForSelector("#unipa-custom-bg-layer .unipa-custom-bg-fill", { timeout: 10000 });
  const bgState = await portal.evaluate(() => {
    const html = document.documentElement;
    const fill = document.querySelector("#unipa-custom-bg-layer .unipa-custom-bg-fill");
    const img = document.querySelector("#unipa-custom-bg-layer .unipa-custom-bg-image");
    return {
      hasFillFlag: html.dataset.unipaCustomBgFill || "",
      fillDisplay: fill ? getComputedStyle(fill).display : "",
      fillFilter: fill ? getComputedStyle(fill).filter : "",
      imgTransform: img ? getComputedStyle(img).transform : ""
    };
  });
  assert.equal(bgState.hasFillFlag, "true", "サイズ超え・縮小時は data-unipa-custom-bg-fill=true になること");
  assert.equal(bgState.fillDisplay, "block", "背面ぼかし補完レイヤーが表示されること");
  assert.ok(bgState.fillFilter.includes("blur"), `補完レイヤーにぼかしが効くこと: ${bgState.fillFilter}`);
  assert.notEqual(bgState.imgTransform, "none", "前面画像に transform が効くこと");

  // ダッシュボード下端リサイズハンドル: ダブルクリックで normal へ戻る
  await portal.waitForSelector(".unipa-dashboard__resize-handle", { timeout: 5000 });
  await portal.locator(".unipa-dashboard__resize-handle").dblclick();
  await portal.waitForFunction(() => document.getElementById("unipa-learning-dashboard")?.dataset.dashboardSize === "normal", null, { timeout: 5000 });

  // popup 背景プレビュー: ズームボタン・ホイール・ダブルクリックリセット
  const popup = await context.newPage();
  t.after(async () => { await popup.close().catch(() => {}); });
  await popup.goto(`chrome-extension://${extensionId}/src/popup/popup.html`);
  await popup.locator("details.settings-section > summary", { hasText: /^背景画像/ }).click();
  await popup.locator("#customBgPreviewWrap").waitFor({ state: "visible", timeout: 5000 });
  assert.equal(await popup.locator("#customBgPreviewWrap").getAttribute("data-needs-fill"), "true");
  await popup.locator("#customBgZoomInButton").click();
  assert.equal(await popup.locator("#customBgScale").inputValue(), "90", "拡大ボタンで +10% されること");
  await popup.locator("#customBgPreviewWrap").dispatchEvent("wheel", { deltaY: -100, cancelable: true });
  assert.equal(await popup.locator("#customBgScale").inputValue(), "100", "上ホイールで +10% されること");
  await popup.locator("#customBgPreviewWrap").dblclick();
  assert.equal(await popup.locator("#customBgPositionX").inputValue(), "50", "ダブルクリックで横位置が50%にリセットされること");
  assert.equal(await popup.locator("#customBgPositionY").inputValue(), "50", "ダブルクリックで縦位置が50%にリセットされること");
  assert.equal(await popup.locator("#customBgScale").inputValue(), "100", "ダブルクリックでサイズが100%にリセットされること");
});
