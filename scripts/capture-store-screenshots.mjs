// Chrome Web Store 掲載用スクリーンショット (1280x800) をモック画面から自動撮影するスクリプト。
// 個人情報・実ログイン不要。dist/store-screenshots/ へ PNG を出力する。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchBrowser, waitForServiceWorker } from "../tests/e2e/browser.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "dist", "store-screenshots");
fs.mkdirSync(outDir, { recursive: true });
const manifestVersion = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8")).version || "2.5";
fs.rmSync(path.join(outDir, "05-release-notes-1280x800.png"), { force: true });

const MOCK_PORTAL_HTML = `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<title>K-SMAPYII</title>
<style>
  body { margin: 0; font-family: "Yu Gothic", Meiryo, sans-serif; background: #f2f5fa; color: #1a1c1e; }
  #headerForm header { display: flex; align-items: center; justify-content: space-between; height: 60px; padding: 0 18px; background: #fff; border-bottom: 1px solid #d5dbe6; }
  #mainMenu { background: #1f4e79; color: #fff; padding: 8px 18px; }
  #menu .ui-menu-list { list-style: none; margin: 0; padding: 0; display: flex; gap: 18px; }
  #menu a { color: #fff; text-decoration: none; font-size: 13px; }
  #mainWrapBottomPortal { max-width: 1200px; margin: 16px auto; padding: 0 16px; display: grid; grid-template-columns: 240px minmax(0, 1fr); gap: 16px; box-sizing: border-box; }
  .portalMain { min-width: 0; }
  .portalSubDetail, #portalSupport, #portalCont { background: #fff; border: 1px solid #d5dbe6; padding: 14px; }
  .ui-tabs-nav { display: flex; flex-wrap: nowrap; gap: 6px; list-style: none; padding: 0; margin: 0 0 10px; border-bottom: 1px solid #d5dbe6; overflow-x: auto; }
  .ui-tabs-nav li { flex: 0 0 auto; white-space: nowrap; padding: 6px 12px; border: 1px solid #d5dbe6; border-bottom: 0; }
  .ui-tabs-nav li a { white-space: nowrap; }
  .ui-tabs-nav li.ui-state-active { background: #e8f1fb; font-weight: 700; }
  .ui-datalist-data { list-style: none; padding: 0; margin: 0; display: grid; gap: 8px; }
  .lessonArea { border: 1px solid #d5dbe6; padding: 10px; background: #fafbfd; }
  .lessonHead { font-size: 12px; font-weight: 700; margin-bottom: 4px; }
  .lessonTitle { font-size: 14px; font-weight: 700; }
</style>
</head>
<body>
  <form id="headerForm"><header><h1>K-SMAPYⅡ</h1><div class="loginInfo">サンプル学生（デモ表示）</div></header></form>
  <div id="mainMenu"><div id="menu"><div class="ui-menubar"><ul class="ui-menu-list">
    <li class="ui-menuitem"><a class="ui-menuitem-link" href="#">共通</a></li>
    <li class="ui-menuitem"><a class="ui-menuitem-link" href="#">教務</a></li>
    <li class="ui-menuitem"><a class="ui-menuitem-link" href="#">履修関連</a></li>
    <li class="ui-menuitem"><a class="ui-menuitem-link" href="#">成績・出欠</a></li>
  </ul></div></div></div>
  <div id="mainWrapBottomPortal">
    <aside class="portalSub"><div class="portalSubDetail"><h3>インフォメーション</h3><p>サンプルポータル表示（モック）</p></div></aside>
    <main class="portalMain">
      <div id="portalSupport">
        <div class="ui-tabs">
          <ul class="ui-tabs-nav">
            <li class="ui-state-active"><a href="#tab-imp">重要</a></li>
            <li><a href="#tab-dead">期限あり</a></li>
          </ul>
          <div class="ui-tabs-panels">
            <div id="tab-imp" class="ui-tabs-panel">
              <ul class="ui-datalist-data">
                <li class="ui-datalist-item"><span class="signPortal">掲示</span> <a class="textTitle" href="#">後期試験時間割の公開について</a> <span class="textDate">2026/11/25</span></li>
                <li class="ui-datalist-item"><span class="signPortal">課題</span> <a class="textTitle" href="#">第8回 小レポート提出</a> <span class="textDate">2026/11/28 23:59</span></li>
              </ul>
            </div>
          </div>
        </div>
      </div>
      <div id="portalCont" style="margin-top:14px;">
        <div id="portalDate"><span class="dateDisp">2026年11月25日（水）</span></div>
        <div id="portalSchedule2">
          <ul class="ui-datalist-data">
            <li class="ui-datalist-item"><div class="lessonArea"><div class="lessonHead"><span class="period">水2限</span></div><div class="lessonTitle">現代社会論A</div></div></li>
            <li class="ui-datalist-item"><div class="lessonArea"><div class="lessonHead"><span class="period">水3限</span></div><div class="lessonTitle">情報リテラシー演習</div></div></li>
            <li class="ui-datalist-item"><div class="lessonArea"><div class="lessonHead"><span class="period">水4限</span></div><div class="lessonTitle">日本史概説B</div></div></li>
          </ul>
        </div>
      </div>
    </main>
  </div>
</body>
</html>`;

async function main() {
  const context = await launchBrowser({ headless: false });
  const sw = await waitForServiceWorker(context);
  if (!sw) throw new Error("Service Worker の起動に失敗しました");
  const extId = new URL(sw.url()).host;

  const setStorage = async (obj) => {
    await sw.evaluate((data) => chrome.storage.local.set(data), obj);
  };
  const backup = await sw.evaluate(() => chrome.storage.local.get(null));

  try {
    await setStorage({
      "unipa.settings": {
        extensionEnabled: true,
        dashboardEnabled: true,
        dashboardSize: "normal",
        themeMode: "light",
        customThemeEnabled: false,
        customBgEnabled: false,
        portalLessonBoxEnabled: true,
        portalLessonColumns: 3,
        courseColorCodingEnabled: true
      },
      "unipa.deadline.entries": {
        entries: [
          { id: "demo-1", type: "課題", title: "第8回 講義リアクションペーパー", lessonName: "現代社会論A", date: "2026/12/25 23:59", dueAt: "2026/12/25 23:59", deadline: "2026/12/25 23:59", status: "unsubmitted" },
          { id: "demo-2", type: "課題", title: "データ分析演習レポート", lessonName: "情報リテラシー演習", date: "2026/12/28 18:00", dueAt: "2026/12/28 18:00", deadline: "2026/12/28 18:00", status: "unsubmitted" }
        ],
        fetchedAt: new Date().toISOString()
      },
      "unipa.questionnaire.entries": [
        { id: "demo-q1", type: "アンケート", title: "中間授業振り返りアンケート", lessonName: "日本史概説B", date: "2026/12/27 23:59", dueAt: "2026/12/27 23:59", deadline: "2026/12/27 23:59", status: "unanswered" }
      ],
      "ksmappyon.license.state": {
        status: "active",
        keyMasked: "****-DEMO",
        plan: "Pro",
        provider: "demo",
        verifiedAt: new Date().toISOString(),
        expiresAt: ""
      },
      "ksmappyon.update.notice": { version: manifestVersion, dismissedAt: new Date().toISOString() }
    });

    const page = await context.newPage();
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.route("https://ksmapy.kokugakuin.ac.jp/**", async (route) => {
      await route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: MOCK_PORTAL_HTML });
    });

    // 1. ライトモード・ダッシュボード
    await page.goto("https://ksmapy.kokugakuin.ac.jp/uprx/up/bs/bsa001/Bsa00101.xhtml", { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(1200);
    await page.screenshot({ path: path.join(outDir, "01-portal-light-1280x800.png") });

    // 2. ダークモード
    await setStorage({ "unipa.settings": { ...(await sw.evaluate(() => chrome.storage.local.get("unipa.settings")))["unipa.settings"], themeMode: "dark" } });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForTimeout(1200);
    await page.screenshot({ path: path.join(outDir, "02-portal-dark-1280x800.png") });

    // 3. カスタムカラー（抹茶プリセット）
    await setStorage({
      "unipa.settings": {
        ...(await sw.evaluate(() => chrome.storage.local.get("unipa.settings")))["unipa.settings"],
        themeMode: "light",
        customThemeEnabled: true,
        customThemeBg: "#f3f6f1",
        customThemeSurface: "#ffffff",
        customThemeText: "#1c261d",
        customThemeAccent: "#2f6f4e"
      }
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForTimeout(1200);
    await page.screenshot({ path: path.join(outDir, "03-portal-custom-theme-1280x800.png") });

    // 4. 全画面設定画面
    await page.goto(`chrome-extension://${extId}/src/popup/popup.html?view=full`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(800);
    await page.screenshot({ path: path.join(outDir, "04-settings-full-1280x800.png") });

    // 5. 機能一覧ページ
    await page.goto(`chrome-extension://${extId}/src/features/features.html`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(800);
    await page.screenshot({ path: path.join(outDir, "05-features-catalog-1280x800.png") });

    console.log("Generated 5 CWS screenshots in:", outDir);
  } finally {
    await sw.evaluate(async (orig) => {
      await chrome.storage.local.clear();
      if (orig && Object.keys(orig).length) await chrome.storage.local.set(orig);
    }, backup).catch(() => {});
    await context.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
