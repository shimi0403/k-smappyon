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

let context;
let sw;
// テストは偽ページで実データを書くため、プロファイルの実データを退避して復元する
// (このプロファイルは実サイト検証にも使うため、偽の課題を残さない)。
const MANAGED_KEYS = ["unipa.deadline.entries", "unipa.bulletin.entries", "submittedCache", "ksmappyon.update.notice", "unipa.settings"];
let managedSnapshot = null;

before(async () => {
  context = await launchBrowser();
  sw = await waitForServiceWorker(context, 15000);
  // 前回起動時の service worker (古いコード) を終了させ、最新で起動し直す
  const extensionId = new URL(sw.url()).host;
  const restarted = context.waitForEvent("serviceworker", { timeout: 15000 }).catch(() => null);
  await sw.evaluate(() => self.close()).catch(() => null);
  await new Promise((resolve) => setTimeout(resolve, 1000));
  const warmup = await context.newPage();
  await warmup.goto(`chrome-extension://${extensionId}/src/popup/popup.html`);
  await warmup.evaluate(() => chrome.runtime.sendMessage({ type: "UNIPA_SETTINGS_CHANGED" })).catch(() => null);
  await warmup.close();
  sw = (await restarted) || sw;
  managedSnapshot = await sw.evaluate((keys) => chrome.storage.local.get(keys), MANAGED_KEYS);
  await context.route("https://ksmapy.kokugakuin.ac.jp/__e2e__/**", (route) => {
    const body = route.request().url().includes("profile") ? FAKE_PROFILE : FAKE_PORTAL;
    return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body });
  });
});

after(async () => {
  if (sw && managedSnapshot !== null) {
    await sw.evaluate(({ keys, snapshot }) => {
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

const storageGet = (key) => sw.evaluate((k) => chrome.storage.local.get(k).then((bag) => bag[k]), key);
const storageSet = (items) => sw.evaluate((value) => chrome.storage.local.set(value), items);
const storageRemove = (key) => sw.evaluate((k) => chrome.storage.local.remove(k), key);

async function openFakePortal({ init } = {}) {
  const page = await context.newPage();
  if (init) await init(page);
  await page.goto(FAKE_URL);
  // applySettings 完了の目印 (theme 属性は main.js が付ける)
  await page.waitForFunction(() => document.documentElement.dataset.unipaTheme, null, { timeout: 15000 });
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

test("content script が注入され、モダンUIがマットに効く", async (t) => {
  const saved = await storageGet("unipa.settings");
  t.after(async () => { await storageSet({ "unipa.settings": saved || {} }); });
  // 既定は配布プリセット (legacy) のため、モダンUIの検証では明示的にONにする
  await storageSet({ "unipa.settings": { ...(saved || {}), modernUiEnabled: true } });
  const page = await openFakePortal();
  const state = await page.evaluate(() => {
    const html = document.documentElement;
    const button = getComputedStyle(document.getElementById("e2e-button"));
    const tab = getComputedStyle(document.getElementById("e2e-tab"));
    return {
      active: html.classList.contains("unipa-ext-active"),
      theme: html.dataset.unipaTheme,
      primary: getComputedStyle(html).getPropertyValue("--unipa-primary").trim(),
      buttonRadius: button.borderTopLeftRadius,
      buttonShadow: button.boxShadow,
      tabShadow: tab.boxShadow,
      taskRadius: getComputedStyle(document.getElementById("e2e-task")).borderTopLeftRadius,
      uiButtonRadius: getComputedStyle(document.getElementById("e2e-ui-button")).borderTopLeftRadius,
      uiButtonShadow: getComputedStyle(document.getElementById("e2e-ui-button")).boxShadow,
      uiDialogRadius: getComputedStyle(document.getElementById("e2e-ui-dialog")).borderTopLeftRadius,
      uiInputRadius: getComputedStyle(document.getElementById("e2e-ui-input")).borderTopLeftRadius,
      wizardRadius: getComputedStyle(document.getElementById("e2e-wizard")).borderTopLeftRadius,
      wizardShadow: getComputedStyle(document.getElementById("e2e-wizard")).boxShadow
    };
  });
  await page.close();
  assert.equal(state.active, true, "html.unipa-ext-active が無い (content script 未注入)");
  assert.equal(state.theme, "modern");
  assert.equal(state.primary, "#29537e", "theme.css のトークンが効いていない");
  assert.equal(state.buttonRadius, "999px", "app.css の !important に負けて角丸が効いていない");
  assert.equal(state.buttonShadow, "none");
  assert.equal(state.tabShadow, "none", "選択タブの下線影が残っている");
  assert.equal(state.taskRadius, "12px", "課題カードだけ角丸が効いていない (row-card と不揃い)");
  assert.equal(state.uiButtonRadius, "999px", "公式ボタンがpillになっていない");
  assert.equal(state.uiButtonShadow, "none", "公式ボタンの影が残っている (マット)");
  assert.equal(state.uiDialogRadius, "20px", "公式ダイアログの角丸が効いていない");
  assert.equal(state.uiInputRadius, "12px", "公式入力欄の角丸が効いていない");
  assert.equal(state.wizardRadius, "20px", "更新ウィザードが角丸(20px)になっていない (legacy見た目)");
  assert.equal(state.wizardShadow, "none", "更新ウィザードに影が残っている (マット)");
});

test("モダンUIは document_start から効く (DOMContentLoaded時点で modern)", async (t) => {
  const saved = await storageGet("unipa.settings");
  t.after(async () => { await storageSet({ "unipa.settings": saved || {} }); });
  // 既定は配布プリセット (legacy) のため、モダンUIの検証では明示的にONにする
  await storageSet({ "unipa.settings": { ...(saved || {}), modernUiEnabled: true } });
  const page = await openFakePortal({
    init: (p) => p.addInitScript(() => {
      window.__themeAtReady = null;
      document.addEventListener("DOMContentLoaded", () => {
        window.__themeAtReady = document.documentElement.dataset.unipaTheme ?? null;
      });
    })
  });
  const state = await page.evaluate(() => ({
    themeAtReady: window.__themeAtReady,
    themeNow: document.documentElement.dataset.unipaTheme ?? null
  }));
  await page.close();
  // 遷移直後に描画される自前UI (更新ウィザード等) が legacy にならないこと
  assert.equal(state.themeAtReady, "modern", "DOMContentLoaded時点でまだテーマが未適用 (自前UIが一度だけlegacyになる)");
  assert.equal(state.themeNow, "modern");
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

test("回答タイマー: 停止設定ONなら自動提出されない (OFFならされる)", async (t) => {  const saved = await storageGet("unipa.settings");
  t.after(async () => { await storageSet({ "unipa.settings": saved || {} }); });

  // OFF: 公式どおり自動提出される (テストの前提確認)
  await storageSet({ "unipa.settings": { ...(saved || {}), stopQuestionnaireTimer: false } });
  const running = await openFakePortal();
  await running.waitForTimeout(3500);
  const runningState = await running.evaluate(() => ({
    autoSubmitted: Boolean(window.__autoSubmitted),
    display: document.getElementById("fake-dispTestTime")?.textContent || ""
  }));
  await running.close();
  assert.equal(runningState.autoSubmitted, true, "OFF設定なのに公式タイマーが自動提出していない (前提が崩れている)");

  // ON: タイマーが止まり自動提出されない
  await storageSet({ "unipa.settings": { ...(saved || {}), stopQuestionnaireTimer: true } });
  const stopped = await openFakePortal();
  await stopped.waitForTimeout(3500);
  const stoppedState = await stopped.evaluate(() => ({
    autoSubmitted: Boolean(window.__autoSubmitted),
    display: document.getElementById("fake-dispTestTime")?.textContent || "",
    chip: Boolean(document.getElementById("unipa-questionnaire-timer-chip"))
  }));
  await stopped.close();
  assert.equal(stoppedState.autoSubmitted, false, "停止設定ONなのに自動提出された (タイマーが止まっていない)");
  assert.notEqual(stoppedState.display, "00:00", "停止設定ONなのに残り時間が0まで進んだ");
  assert.equal(stoppedState.chip, true, "停止中であることが画面上で確認できない");
});

test("system+OS light はモダンlight: mode属性・面は自前light・フォントは等幅", async (t) => {
  const saved = await storageGet("unipa.settings");
  t.after(async () => { await storageSet({ "unipa.settings": saved || {} }); });
  // 既定は配布プリセット (legacy) のため、自前テーマの検証では明示的にモダンONにする
  await storageSet({ "unipa.settings": { ...(saved || {}), modernUiEnabled: true } });
  const page = await openFakePortal();
  const state = await page.evaluate(() => ({
    mode: document.documentElement.dataset.unipaThemeMode ?? null,
    surface: getComputedStyle(document.getElementById("e2e-surface")).backgroundColor,
    bodyFont: getComputedStyle(document.body).fontFamily
  }));
  await page.close();
  assert.equal(state.mode, "light", "system (OS light) で mode属性が light になっていない");
  assert.equal(state.surface, "rgb(253, 251, 255)", "dashboardの面が自前lightトークンになっていない");
  assert.ok(state.bodyFont.includes("Consolas"), "modernスコープのbodyフォントが等幅になっていない");
});

test("自前ダーク: themeMode=dark で面と文字が暗色になる / DR有効時はDR優先で自前ダークを出さない", async (t) => {
  const saved = await storageGet("unipa.settings");
  t.after(async () => { await storageSet({ "unipa.settings": saved || {} }); });
  await storageSet({ "unipa.settings": { ...(saved || {}), themeMode: "dark", modernUiEnabled: true } });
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

test("Dark Reader互換: DR検出で自前pin色を解放し、外部CSSの色が勝つ (形は残る)", async (t) => {
  const saved = await storageGet("unipa.settings");
  t.after(async () => { await storageSet({ "unipa.settings": saved || {} }); });
  // 既定は配布プリセット (legacy) のため、モダンUIの検証では明示的にONにする
  await storageSet({ "unipa.settings": { ...(saved || {}), modernUiEnabled: true } });
  const page = await openFakePortal();
  // fake Dark Reader: style.darkreader を head に注入 (watcher はこれを検出して data-unipa-darkreader を立てる)。
  // is-primary は外して置く → DR下で primary の面が透明になるのは unpin block の効能の証明になる
  // (unpin が無いと自前 pin の rgb(41,83,126) / app.css の旧色が復活する)。
  await page.evaluate(() => {
    const style = document.createElement("style");
    style.className = "darkreader";
    style.textContent = `html:not(#darkreader) body .unipa-button:not(.is-primary) { background: magenta !important; border-radius: 0; } html:not(#darkreader) body #e2e-surface { background: #2b2d42 !important; }`;
    document.head.appendChild(style);
  });
  await page.waitForFunction(() => document.documentElement.dataset.unipaDarkreader === "true", null, { timeout: 5000 });
  const state = await page.evaluate(() => ({
    buttonBg: getComputedStyle(document.getElementById("e2e-button")).backgroundColor,
    buttonRadius: getComputedStyle(document.getElementById("e2e-button")).borderTopLeftRadius,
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
    tabColor: getComputedStyle(document.getElementById("e2e-tab")).color,
    buttonRadius: getComputedStyle(document.getElementById("e2e-button")).borderTopLeftRadius
  }));
  await page.close();
  assert.equal(state.buttonRadius, "999px", "形 (radius) が Dark Reader 相当のCSSに負けた");
  assert.equal(state.buttonBg, "rgb(255, 0, 255)", "自部品の色がDark Reader相当のCSSで上書きできていない");
  assert.equal(state.surface, "rgb(43, 45, 66)", "dashboard面がDark Reader相当のCSSで上書きできていない");
  assert.equal(state.primaryBg, "rgba(0, 0, 0, 0)", "DR下で primary pin が解放されていない (unpin blockが効いていない)");
  assert.notEqual(state.tabColor, "rgb(0, 28, 56)", "DR下でタブの文字色pin (on-primary-soft) が解放されていない (color: unset が効いていない)");
  assert.equal(restored.surface, "rgb(253, 251, 255)", "Dark Reader 撤去後に自前lightに戻っていない");
  assert.equal(restored.primaryBg, "rgb(41, 83, 126)", "Dark Reader 撤去後に primary ボタンの自前色へ戻っていない");
  assert.equal(restored.tabColor, "rgb(0, 28, 56)", "Dark Reader 撤去後にタブの自前文字色へ戻っていない");
  assert.equal(restored.buttonRadius, "999px", "Dark Reader 撤去後に radius が復元していない");
});

test("Dark Reader下: メンテナンス帯 (「操作を控えてください」) もDark Reader配色に従う", async () => {
  const page = await openFakePortal();
  await page.evaluate(() => {
    const style = document.createElement("style");
    style.className = "darkreader";
    // 現実のDark Reader相当の詳細度 (id は1つ・class無し) に合わせ、
    // app.css の #id important 固定より弱くする → theme.css のunpinが無いと勝てない
    style.textContent = "html body #unipa-maintenance-banner { background: #203040 !important; color: #eeeeee !important; }";
    document.head.appendChild(style);
  });
  await page.waitForFunction(() => document.documentElement.dataset.unipaDarkreader === "true", null, { timeout: 5000 });
  const state = await page.evaluate(() => {
    let banner = document.getElementById("unipa-maintenance-banner");
    if (!banner) {
      banner = document.createElement("div");
      banner.id = "unipa-maintenance-banner";
      banner.dataset.mode = "in";
      banner.textContent = "定期メンテナンス中(2:00〜5:00)のため操作を控えてください。";
      document.body.prepend(banner);
    }
    const style = getComputedStyle(banner);
    return { bg: style.backgroundColor, color: style.color };
  });
  await page.close();
  // theme.css のunpin (unset !important) が app.css の #id important 固定を解除している
  assert.notEqual(state.bg, "rgb(241, 243, 249)", "メンテナンス帯が拡張の light色 (--unipa-surface-soft) のまま (Dark Reader 対応が効いていない)");
  assert.notEqual(state.color, "rgb(26, 28, 30)", "メンテナンス帯の文字色が拡張の固定色 (--unipa-text) のまま (Dark Reader 対応が効いていない)");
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
  // 既定は配布プリセット (legacy) のため、自前UIの検証では明示的にモダンONにする
  await storageSet({ "unipa.settings": { ...(saved || {}), modernUiEnabled: true } });
  await storageSet({ "ksmappyon.update.notice": { version: "0.0" } });
  const page = await openFakePortal();
  const card = page.locator("#unipa-update-notice .unipa-update-notice__card");
  await card.waitFor({ timeout: 15000 });
  const look = await card.evaluate((node) => {
    const style = getComputedStyle(node);
    return {
      shadow: style.boxShadow,
      radius: style.borderTopLeftRadius,
      title: node.querySelector(".unipa-update-notice__title")?.textContent || "",
      body: node.querySelector(".unipa-update-notice__text")?.textContent || "",
      buttons: Array.from(node.querySelectorAll("button")).map((button) => button.textContent)
    };
  });
  assert.equal(look.shadow, "none");
  assert.equal(look.radius, "20px");
  const version = await sw.evaluate(() => chrome.runtime.getManifest().version);
  assert.equal(look.title, `k-smappyon v${version} に更新されました`, "トーストのバージョンが古い");
  assert.ok(look.body.length > 10, "更新内容の本文が空");
  assert.deepEqual(look.buttons, ["更新履歴", "後で"], "トーストのボタンが想定と違う");
  // 「更新履歴」は別ページへ飛ばさずオーバーレイで見る
  await page.getByRole("button", { name: "更新履歴" }).click();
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
  const version = await sw.evaluate(() => chrome.runtime.getManifest().version);
  const page = await openFakePortal();
  await page.locator("#unipa-update-notice").waitFor({ timeout: 15000 });
  await page.getByRole("button", { name: "後で" }).click();
  await page.locator("#unipa-update-notice").waitFor({ state: "detached" });
  const record = await storageGet("ksmappyon.update.notice");
  await page.close();
  assert.equal(record?.version, version, "「後で」で現行版が記録されない");
});

test("キャッシュ削除: 更新案内がもう一度出る", async (t) => {
  const saved = await storageGet("ksmappyon.update.notice");
  t.after(async () => { await storageSet({ "ksmappyon.update.notice": saved || {} }); });
  const extensionId = new URL(sw.url()).host;
  const version = await sw.evaluate(() => chrome.runtime.getManifest().version);
  // 現行版を「見た」状態にしておく (この状態ではトーストが出ない)
  await storageSet({ "ksmappyon.update.notice": { version, dismissedAt: "2026-01-01T00:00:00.000Z" } });

  const popup = await context.newPage();
  popup.on("dialog", (dialog) => dialog.accept());
  await popup.goto(`chrome-extension://${extensionId}/src/popup/popup.html`);
  await popup.click('[data-popup-tab="system"]');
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
  const extensionId = new URL(sw.url()).host;
  const version = await sw.evaluate(() => chrome.runtime.getManifest().version);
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
  assert.ok(view.features.length > 0, "新機能が表示されない");
  assert.ok(view.fixes.length > 0, "修正内容が表示されない");
  assert.equal(view.radius, "20px", "更新履歴がMaterial You (角丸20px) になっていない");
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

test("popup: 設定画面は常にMaterial You (legacy切替はページ側だけ)", async (t) => {
  const saved = await storageGet("unipa.settings");
  t.after(async () => { await storageSet({ "unipa.settings": saved || {} }); });
  // 既定は配布プリセット (modern=OFF) のため、切替検証はモダンONから始める
  await storageSet({ "unipa.settings": { ...(saved || {}), modernUiEnabled: true } });
  const portal = await openFakePortal();
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${new URL(sw.url()).host}/src/popup/popup.html`);
  await popup.waitForFunction(() => document.body.dataset.unipaTheme === "modern");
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

  // ページ側は従来どおり切替できる (設定画面はmodernのまま)
  await popup.evaluate(() => document.getElementById("modernUiEnabled").click());
  await portal.waitForFunction(() => document.documentElement.dataset.unipaTheme === "legacy");
  assert.equal(await popup.evaluate(() => document.body.dataset.unipaTheme), "modern", "設定画面がlegacyに戻っている");
  // 元に戻す (テスト用プロファイルを既定状態に保つ)
  await popup.evaluate(() => document.getElementById("modernUiEnabled").click());
  await portal.waitForFunction(() => document.documentElement.dataset.unipaTheme === "modern");
  await popup.close();
  await portal.close();
});

test("popup: ダーク配色 (themeMode=dark) が popup に効く / 拡張無効ならダークにしない", async (t) => {
  const saved = await storageGet("unipa.settings");
  t.after(async () => { await storageSet({ "unipa.settings": saved || {} }); });
  const extensionId = new URL(sw.url()).host;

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
  await offPopup.waitForFunction(() => document.body.dataset.unipaTheme, null, { timeout: 10000 });
  const off = await offPopup.evaluate(() => ({
    mode: document.body.dataset.unipaThemeMode ?? null,
    bg: getComputedStyle(document.body).backgroundColor
  }));
  await offPopup.close();
  assert.equal(off.mode, "light", "拡張が無効なのに popup がダークのまま");
  assert.notEqual(off.bg, "rgb(18, 20, 26)", "拡張が無効なのに popup が暗色のまま");
});

test("popup: スマートモードONでも設定は変更できる / 「設定の固定」は即時に効く", async (t) => {
  const saved = await storageGet("unipa.settings");
  t.after(async () => { await storageSet({ "unipa.settings": saved || {} }); });
  const extensionId = new URL(sw.url()).host;
  await storageSet({
    "unipa.settings": {
      ...(saved || {}),
      modernUiEnabled: true,
      smartModeEnabled: false,
      lockOfficialSettings: false,
      portalConsolidationEnabled: false
    }
  });
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/src/popup/popup.html`);
  await popup.waitForFunction(() => document.body.dataset.unipaTheme === "modern");

  // ID 重複があると 2つめのcontrolが保存されない
  const dup = await popup.evaluate(() => {
    const ids = {};
    document.querySelectorAll("[id]").forEach((el) => { ids[el.id] = (ids[el.id] || 0) + 1; });
    return Object.entries(ids).filter(([, count]) => count > 1).map(([id]) => id);
  });
  assert.deepEqual(dup, [], "popup に ID が重複している");

  // スマートモードOFFでも入力が固まらない (変更できる)
  const disabled = await popup.evaluate(() => document.querySelectorAll("input:disabled, select:disabled").length);
  assert.equal(disabled, 0, "設定が変更できない");

  // スマートモードをONにすると 重要タブ統合が自動でONになる
  await popup.evaluate(() => {
    const el = document.getElementById("smartModeEnabled");
    el.checked = true;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await popup.waitForFunction(() => document.getElementById("portalConsolidationEnabled")?.checked === true, null, { timeout: 10000 });
  const storedAfterSmart = await storageGet("unipa.settings");
  assert.equal(storedAfterSmart?.portalConsolidationEnabled, true, "スマートモードONで重要タブ統合がONにならない");
  assert.equal(storedAfterSmart?.smartModeEnabled, true, "スマートモードが保存されない");

  // スマートモードONでも 入力は固まらない
  const disabledSmart = await popup.evaluate(() => document.querySelectorAll("input:disabled, select:disabled").length);
  assert.equal(disabledSmart, 0, "スマートモードONで設定が変更できない");

  // 「設定の固定」ON → 公式の表示トグルが固定 / OFF → すぐ解除 (再読込不要)
  await popup.evaluate(() => {
    const el = document.getElementById("lockOfficialSettings");
    el.checked = true;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await popup.waitForFunction(() => document.getElementById("showTopMenuCommon")?.disabled === true, null, { timeout: 10000 });
  await popup.evaluate(() => {
    const el = document.getElementById("lockOfficialSettings");
    el.checked = false;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await popup.waitForFunction(() => document.getElementById("showTopMenuCommon")?.disabled === false, null, { timeout: 10000 });
  const stillLocked = await popup.evaluate(() => document.querySelectorAll("input:disabled, select:disabled").length);
  assert.equal(stillLocked, 0, "「設定の固定」をOFFにしても入力が固まったまま");

  // 統合トグルは自分でOFFできる
  await popup.evaluate(() => {
    const el = document.getElementById("portalConsolidationEnabled");
    el.checked = false;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await popup.waitForTimeout(800);
  const stored = await storageGet("unipa.settings");
  assert.equal(stored?.portalConsolidationEnabled, false, "重要タブ統合をOFFにできない");
  await popup.close();
});

test("popup: 更新情報タブで更新内容のポップアップが即開き、閉じると元のタブへ戻る", async () => {
  const extensionId = new URL(sw.url()).host;
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/src/popup/popup.html`);
  await popup.waitForFunction(() => document.body.dataset.unipaTheme === "modern");

  // タブ構成: ホーム / クラスプロファイル / 見た目 / 詳細設定 / 更新情報
  assert.deepEqual(
    await popup.evaluate(() => Array.from(document.querySelectorAll("[data-popup-tab]")).map((t) => t.textContent.trim())),
    ["ホーム", "クラスプロファイル", "見た目", "追加機能", "更新情報"],
    "タブの並びが違う"
  );

  // 「更新情報」を押すと即ポップアップ (iframe) が出る
  await popup.getByRole("tab", { name: "更新情報" }).click();
  const overlay = popup.locator("#unipa-popup-update-overlay");
  await overlay.waitFor({ timeout: 5000 });
  const frameSrc = await overlay.evaluate((node) => node.querySelector("iframe")?.getAttribute("src") || "");
  assert.ok(frameSrc.includes("welcome.html"), "更新内容のiframeが開かない");
  assert.ok(frameSrc.includes("embed=1"), "更新内容の埋め込み指定が無い");
  await popup.frameLocator("#unipa-popup-update-overlay iframe").locator("#currentVersion").waitFor({ timeout: 10000 });

  // 閉じると元のタブ (ホーム) へ戻る
  await popup.getByRole("button", { name: "閉じる" }).click();
  await overlay.waitFor({ state: "detached" });
  const active = await popup.evaluate(() => document.querySelector('[data-popup-tab][aria-selected="true"]')?.dataset.popupTab);
  assert.equal(active, "home", "ポップアップを閉じた後のタブが違う");

  // Esc でも閉じられる
  await popup.getByRole("tab", { name: "更新情報" }).click();
  await popup.locator("#unipa-popup-update-overlay").waitFor({ timeout: 5000 });
  await popup.keyboard.press("Escape");
  await popup.locator("#unipa-popup-update-overlay").waitFor({ state: "detached" });
  assert.equal(await popup.evaluate(() => document.querySelector('[data-popup-tab][aria-selected="true"]')?.dataset.popupTab), "home", "Escで閉じた後のタブが違う");

  // 別タブから更新情報へ移ると元のタブへ戻る
  await popup.getByRole("tab", { name: "見た目" }).click();
  await popup.getByRole("tab", { name: "更新情報" }).click();
  await popup.locator("#unipa-popup-update-overlay").waitFor({ timeout: 5000 });
  await popup.getByRole("button", { name: "閉じる" }).click();
  await popup.locator("#unipa-popup-update-overlay").waitFor({ state: "detached" });
  assert.equal(await popup.evaluate(() => document.querySelector('[data-popup-tab][aria-selected="true"]')?.dataset.popupTab), "misc", "見た目から更新情報を開いた後の戻り先が違う");
  await popup.close();
});
