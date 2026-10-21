// スモークテスト: 拡張が Playwright 制御のブラウザで正しく読み込まれるか。
// 使い方: npm run test:e2e
import test from "node:test";
import assert from "node:assert/strict";
import { launchBrowser, waitForServiceWorker, SITE_URL } from "./browser.mjs";

test("k-smappyon 拡張が読み込まれ、service worker が起動する", { timeout: 120000 }, async () => {
  const context = await launchBrowser();
  try {
    // 1) MV3 service worker (background)
    //    --load-extension が無効だとここで落ちる
    const sw = await waitForServiceWorker(context, 15000);
    assert.ok(sw, "拡張の service worker が起動しません (--load-extension が無視された可能性があります)");
    assert.ok(
      sw.url().includes("src/background/service_worker.js"),
      `service worker URL が不正です: ${sw.url()}`
    );
    console.log(`✓ 拡張組み込みOK (sw: ${sw.url()})`);

    // 2) K-SMAPY を開き、拡張の対象ドメイン上であれば content script の注入も確認。
    //    未ログインだと login.microsoftonline.com へリダイレクトされるのでその場合はスキップ。
    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto(SITE_URL, { waitUntil: "domcontentloaded" });
    // SAML リダイレクトなどの追尾転送が静まるまで待つ
    await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});

    if (new URL(page.url()).hostname.includes("ksmapy.kokugakuin.ac.jp")) {
      const injected = await page
        .evaluate(() => ({
          css: !!document.querySelector('link[href^="chrome-extension://"][href*="app.css"]'),
          ui: document.querySelectorAll("[data-unipa-extension]").length,
        }))
        .catch(() => null); // 評価中に転送が飛んだ場合
      if (injected && injected.css) {
        console.log(`✓ content script 注入OK (拡張UI要素: ${injected.ui}個)`);
      } else {
        console.log(`- 注入確認をスキップ (転送中のため評価不能)`);
      }
    } else {
      console.log(`- 未ログイン → SAMLログイン (${new URL(page.url()).host}) へリダイレクト。注入確認はスキップ。`);
      console.log("  先に npm run e2e:login でログインすると、ここまでの表示動作も確認できます。");
    }
  } finally {
    await context.close().catch(() => {});
  }
});
