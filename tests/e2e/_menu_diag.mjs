// 診断: トップページのフレーム + リンク要素の形を見る (一時)
import { launchBrowser, SITE_URL } from "./browser.mjs";
// isInternal 未export?ない使う場合rawルール…

const context = await launchBrowser();
const page = context.pages()[0] ?? (await context.newPage());
await page.goto(SITE_URL, { waitUntil: "domcontentloaded", timeout: 45000 });
await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});

for (const frame of page.frames()) {
  const url = frame.url();
  if (!/kokugakuin/.test(url) && url !== "about:blank") continue;
  const anchors = await frame.evaluate(() => {
    const list = Array.from(document.querySelectorAll("a[id], a[href]")).slice(0, 60);
    return list.map((a) => ({
      tag: "a",
      id: a.id ?? null,
      href: (a.getAttribute("href") ?? "").slice(0, 60),
      onclick: (a.getAttribute("onclick") ?? "").slice(0, 120),
      cls: a.className.slice(0, 40),
      text: (a.textContent ?? "").trim().slice(0, 30),
    }));
  });
  console.log(`\n===== FRAME ${url.slice(0, 90)}  anchors=${anchors.length}`);
  for (const a of anchors) console.log(JSON.stringify(a));
}
await context.close().catch(() => {});
process.exit(0);
