// 通信解析 (recon): K-SMAPY (JSF/PrimeFaces, frames構成) の全ページを巡回しAPIを一覧化。
// 結果: docs/recon/network.json + summary.md (他セッション参照は docs/recon/README.md)
//
// 仕様:
// - 外部ドメイン (login.microsoftonline.com/msauth.net 以外) 全遮断 → 外部ページへ飛ばない
// - popupWindow.xhtml (外部サービスハブ) は巡回除外
// - URL収集は <a href> + 全frameのHTML/JS内の .xhtml リテラル両方 (JSFメニュー対応)
// - 巡回は GET ページ遷移のみ (提出POSTは踏まない)
// - 認証ヘッダ/トークンは出力時 <省略> マスク
import fsp from "node:fs/promises";
import path from "node:path";
import { launchBrowser, PROFILE_DIR, EXTENSION_PATH, resolveHeliumExecutable } from "./browser.mjs";
import { fileURLToPath } from "node:url";

const OUT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../docs/recon");
const SITE_HOST = "ksmapy.kokugakuin.ac.jp";
const SITE_ORIGIN = `https://${SITE_HOST}`;
const SITE_URL = process.env.KSMPY_URL ?? SITE_ORIGIN;

const MAX_PAGES = Number(process.env.KSMPY_RECON_MAX_PAGES ?? 250);
const SETTLE_MS = 800;
const BETWEEN_PAGES_MS = 300;
const BODY_CAPTURE_LIMIT = 150_000;

// 認証用に許可する外部 (SSOフロー) 以外は全部abort
const ALLOWED_EXTERNAL = /login\.microsoftonline\.com|login\.windows\.net|msauth\.net|(\.|^|\/)akamaihd\.net|azureedge\.net/;

// ---------------- helpers ----------------

/** K-SMAPY 本体 (ksmapy.kokugakuin.ac.jp のみ) のURLか。他subドメイン(opac等)は外扱い */
function isInternal(url) {
  return /(^https?:\/\/)ksmapy\.kokugakuin\.ac\.jp(\/|$)/.test((url ?? "").split("#")[0]);
}

/** authプロバイダ (SSO) か */
function isAuthProvider(url) {
  return ALLOWED_EXTERNAL.test((url ?? ""));
}

/** JSFメニューやJS literalsから .xhtml パスを雑に抽出 */
function extractXhtmlUrls(text) {
  if (!text) return [];
  const out = [];
  const re = /([A-Za-z0-9_/.-]{0,120}\.xhtml(?:\?[^"'\s<>]{0,200})?)/g;
  let m;
  while ((m = re.exec(text))) {
    const frag = m[1];
    if (!/^https?:/i.test(frag) && !frag.startsWith("/")) continue; // 相対多数は粗ゆる
    out.push(frag);
  }
  return out;
}

const SENSITIVE_PARAM = /(^|_)(token|code|samlrequest|relaystate|ticket|jwt|password|signature|key)$/i;
const SENSITIVE_HEADER = /^(authorization|cookie|set-cookie|x-csrf-token|password|secret)$/i;

function sanitizeUrl(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    return "<<invalid-url>>";
  }
  if (u.hostname !== SITE_HOST) return `${u.protocol}//${u.hostname}<<external>>`;
  for (const key of [...u.searchParams.keys()]) {
    if (SENSITIVE_PARAM.test(key)) u.searchParams.set(key, "<省略>");
  }
  return u.toString();
}

function maskHeaders(headers = {}) {
  const out = {};
  for (const [k, v] of Object.entries(headers)) out[k] = SENSITIVE_HEADER.test(k) ? "<省略>" : v;
  return out;
}

function maskPostData(text, limit = 500) {
  if (!text) return text;
  const short = text.slice(0, limit);
  return short.replace(
    /(password|token|secret|csrf|saml|jwt|authorization|signature)[^&=\s"']*(=|":\s*)[^&\s"',}]+/gi,
    "$1$2<省略>"
  );
}

/**値の形状だけ取り出す (深さ3) */
function shape(value, depth = 0) {
  if (depth > 3) return "…";
  if (value === null) return "null";
  if (Array.isArray(value)) return value.length ? [shape(value[0], depth + 1)] : [];
  if (typeof value === "object") {
    const out = {};
    for (const k of Object.keys(value).slice(0, 25)) out[k] = shape(value[k], depth + 1);
    if (Object.keys(value).length > 25) out["…(more keys)"] = Object.keys(value).length - 25;
    return out;
  }
  return typeof value;
}

function parseJsonShape(text) {
  try {
    const parsed = JSON.parse(text);
    return Array.isArray(parsed) ? { arrayLen: parsed.length, item: shape(parsed) } : shape(parsed);
  } catch {
    return null;
  }
}

// ---------------- main ----------------

const startedAt = new Date();
console.log(`recon start: ${startedAt.toLocaleString()}`);
console.log(`profile: ${PROFILE_DIR}`);

const context = await launchBrowser();
const page = context.pages()[0] ?? (await context.newPage());

/** 外部への遷移(sys)把它all遮断する (SSOのみ通す)。巡回中のみ有効 */
let blocking = false;
await context.route("**/*", (route) => {
  const u = route.request().url();
  if (!blocking) return route.continue();
  if (isInternal(u) || isAuthProvider(u) || u.startsWith("chrome-extension://")) return route.continue();
  return route.abort("blockedbyclient");
});

// 外部 = target=_blank / window.open を遮断
context.on("page", async (newPage) => {
  try {
    if (!blocking) return;
    await newPage.waitForLoadState("commit", { timeout: 8000 }).catch(() => {});
    const u = newPage.url();
    if (isInternal(u) || isAuthProvider(u)) return;
    console.log(`  [popup blocked] ${u.slice(0, 90)}`);
    await newPage.close().catch(() => {});
  } catch {
    /* noop */
  }
});

const records = [];
let currentPageIndex = -1;
let counter = { xhr: 0 };

context.on("request", (req) => {
  const type = req.resourceType();
  if (type !== "xhr" && type !== "fetch") return;
  let swUrl = null;
  try {
    swUrl = req.serviceWorker?.()?.url?.() ?? null;
  } catch {
    /* noop */
  }
  let frameUrl = null;
  try {
    frameUrl = req.frame()?.url() ?? null;
  } catch {
    /* noop */
  }
  let postData = null;
  try {
    postData = req.postData() ?? null;
  } catch {
    /* noop */
  }
  records.push({
    seq: currentPageIndex,
    method: req.method(),
    url: sanitizeUrl(req.url()),
    type,
    origin: swUrl
      ? "extension-serviceworker"
      : frameUrl?.startsWith("chrome-extension://")
        ? "extension-frame"
        : frameUrl?.includes(SITE_HOST)
          ? "ksmapy-frame"
          : frameUrl
            ? "subframe"
            : "unknown",
    headers: maskHeaders(req.headers()),
    postData: postData ? maskPostData(postData) : undefined,
  });
  counter.xhr++;
});

context.on("response", async (resp) => {
  try {
    const req = resp.request();
    if (req.resourceType() !== "xhr" && req.resourceType() !== "fetch") return;
    const headers = resp.headers();
    const contentType = headers["content-type"] ?? "";
    const size = Number(headers["content-length"] || 0) || null;
    const item = {
      seq: currentPageIndex,
      method: req.method(),
      url: sanitizeUrl(resp.url()),
      status: resp.status(),
      contentType,
      size,
    };
    if (
      item.status >= 200 &&
      item.status < 400 &&
      /json|text/i.test(contentType) &&
      size != null &&
      size <= BODY_CAPTURE_LIMIT
    ) {
      const text = await resp.text().catch(() => null);
      if (text) item.jsonShape = parseJsonShape(text.slice(0, BODY_CAPTURE_LIMIT));
    }
    records.push(item);
  } catch {
    /* noop */
  }
});

/**
 * K-SMAPY に飛び、SSOに飞ばされたら手動ログインを待つ。
 * 以降は internal ドメインに居ることを保証 (false = timeout)
 */
async function ensureReadySite() {
  try {
    await page.goto(SITE_URL, { waitUntil: "domcontentloaded", timeout: 45_000 });
    await page.waitForLoadState("networkidle", { timeout: 12_000 }).catch(() => {});
  } catch {
    /* noop */
  }
  if (isInternal(page.url())) return true;
  console.log(`\n★ ログインが必要です。開いたブラウザで手動ログインしてください (自動検出で続行します)`);
  let printed = false;
  for (let t0 = Date.now(); await new Promise((r) => setTimeout(r, 3000)); ) {
    if (Date.now() - t0 > 30 * 60_000) return false;
    if (isInternal(page.url())) return true;
    if (!printed) {
      printed = true;
      console.log(`   現在のURL: ${page.url().slice(0, 100)}`);
    }
  }
}

async function collectFromFrames() {
  // 全frameの <a href> + XHMLリテラル を収集
  const results = [];
  for (const frame of page.frames()) {
    try {
      const info = {
        frameUrl: frame.url(),
        links: [],
        jsUrls: [],
      };
      info.links = await frame.evaluate(() =>
        Array.from(document.querySelectorAll("a[href]"))
          .map((a) => a.getAttribute("href"))
          .filter(Boolean)
      );
      const html = await frame.evaluate(() => document.documentElement.outerHTML).catch(() => "");
      info.jsUrls = extractXhtmlUrls(html);
      results.push(info);
    } catch {
      /* detach等は無視 */
    }
  }
  return results;
}

// --- 巡回 ---
const visited = new Map(); // normalizedUrl -> record
const queue = [SITE_URL];

let pageIndex = 0;
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push({ seq: currentPageIndex, message: String(e).slice(0, 300) }));

/** 恒同一URL正規化 */
function normUrl(raw) {
  try {
    const u = new URL(raw);
    u.hash = "";
    return u.toString();
  } catch {
    return null;
  }
}

async function waitForBackInternal(maxMs = 30 * 60_000) {
  console.log(`★ セッション切れ → 開いたブラウザ内でログインしてください (完了したらこのタブに自動で戻ります)`);
  for (let t0 = Date.now(); await new Promise((r) => setTimeout(r, 3000)); ) {
    if (Date.now() - t0 > maxMs) return false;
    if (isInternal(page.url())) return true;
  }
}

/**
 * メニュー(PrimeFaces)の末端リンクを列挙
 * - `.ui-menuitem-link:not(.ui-submenu-link)` = 葉メニュー
 * - window.open/logout 系は除外 (popupは遮断ずみ)
 */
async function snapshotMenuLeaves(frame) {
  return frame.evaluate(() => {
    const out = [];
    for (const a of document.querySelectorAll("a.ui-menuitem-link:not(.ui-submenu-link)")) {
      const oc = a.getAttribute("onclick") ?? "";
      if (/window\.open|logout/i.test(oc)) continue;
      const text = (a.textContent ?? "").trim();
      if (text) out.push(text);
    }
    return out;
  });
}

async function clickMenuByText(frame, text, nth) {
  return frame.evaluate(
    ([t, n]) => {
      const els = [...document.querySelectorAll("a.ui-menuitem-link:not(.ui-submenu-link)")].filter(
        (a) => (a.textContent ?? "").trim() === t
      );
      const el = els[Math.min(n, els.length - 1)];
      if (!el) return false;
      el.click();
      return true;
    },
    [text, nth]
  );
}

async function collectLayoutMetrics() {
  try {
    return await page.evaluate(() => {
      const selectors = [
        "header", "header h1", "header .loginInfo", "header nav", "header nav li .headerBtn",
        "#mainMenu", "#mainWrapTop", "#mainWrapBottom", "#funcHeader", "#funcLeftContent", "#funcContent",
        "#portalSupport", "#portalCont", ".portalSub", ".portalSubDetail", ".infoBtn", ".infoIcon",
        ".portalMain", "#portalDate", ".dateBtnArea button", ".myscheduleArea", ".ourscheduleArea",
        ".lessonArea", ".cpTopArea", ".searchArea", ".ui-datatable table", "footer"
      ];
      const boxes = [];
      for (const sel of selectors) {
        const el = document.querySelector(sel);
        if (!el) continue;
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        boxes.push({
          sel,
          x: Math.round(r.x),
          y: Math.round(r.y),
          w: Math.round(r.width),
          h: Math.round(r.height),
          bg: cs.backgroundColor,
          color: cs.color,
          borderColor: cs.borderTopColor,
          radius: cs.borderTopLeftRadius
        });
      }
      return {
        viewport: { width: window.innerWidth, height: window.innerHeight },
        iconCounts: {
          headerBtn: document.querySelectorAll(".headerBtn").length,
          infoBtn: document.querySelectorAll(".infoBtn").length,
          faIcons: document.querySelectorAll(".fa").length,
          tables: document.querySelectorAll("table").length
        },
        boxes
      };
    });
  } catch {
    return null;
  }
}

/**
 * メニューを1つずつクリックして遷移先URLを記録する。
 * 毎回トップに戻る前提 (ページ単体でしかメニュー持たないため resetting)。
 */
async function menuTraversal() {
  const menuTexts = await snapshotMenuLeaves(page.mainFrame());
  console.log(`menu leaf items: ${menuTexts.length}`);
  const byText = new Map();
  for (const t of menuTexts) byText.set(t, (byText.get(t) || 0) + 1);

  for (const [text, count] of byText) {
    for (let nth = 0; nth < Math.min(count, 3); nth++) {
      const key = `menu:${text}:${nth}`;
      // リセット: 内部でなければ手動ログイン待ち → トップへ
      if (!isInternal(page.url())) {
        if (!(await waitForBackInternal())) return;
      }
      if (!page.url().startsWith(SITE_ORIGIN)) {
        await page.goto(SITE_URL, { waitUntil: "domcontentloaded", timeout: 45_000 }).catch(() => {});
        await page.waitForLoadState("networkidle", { timeout: 12_000 }).catch(() => {});
        await page.waitForTimeout(SETTLE_MS);
      }
      pageIndex++;
      currentPageIndex = pageIndex;
      visited.set(key, { pageIndex, title: `${text}(menu#${nth})`, inputUrl: key });

      const okClick = await clickMenuByText(page.mainFrame(), text, nth);
      if (!okClick) {
        visited.get(key).error = "click-failed";
        continue;
      }
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
      await page.waitForTimeout(SETTLE_MS);
      const finalUrl = page.url();
      const title = await page.title().catch(() => null);
      const layout = await collectLayoutMetrics();
      visited.set(key, { pageIndex, title: `${text}${count > 1 ? `#${nth + 1}` : ""}`, finalUrl: sanitizeUrl(finalUrl), via: "menu-click", layout });
      console.log(`[menu ${pageIndex}] ${text} → ${finalUrl.slice(0, 90)}`);

      // 遷移先からURL要素があればBFSに追加
      try {
        const frameInfos = await collectFromFrames();
        for (const fi of frameInfos) {
          for (const h of fi.links ?? []) {
            try {
              const u = new URL(h, fi.frameUrl || finalUrl);
              if (!isInternal(u.toString())) continue;
              u.hash = "";
              if (!visited.has(u.toString())) queue.push(u.toString());
            } catch {
              /* noop */
            }
          }
          for (const rel of fi.jsUrls ?? []) {
            try {
              const abs = rel.startsWith("http") ? new URL(rel) : new URL(rel, SITE_ORIGIN);
              if (!isInternal(abs.toString())) continue;
              abs.hash = "";
              if (!visited.has(abs.toString())) queue.push(abs.toString());
            } catch {
              /* noop */
            }
          }
        }
      } catch {
        /* noop */
      }

      await new Promise((r) => setTimeout(r, BETWEEN_PAGES_MS));
    }
  }
  currentPageIndex = -1;
}

async function crawl() {
  blocking = true; // 巡回中は外部遮断
  try {
    while (queue.length > 0 && visited.size < MAX_PAGES) {
      const raw = queue.shift();
      const pageUrl = normUrl(raw);
      if (!pageUrl || visited.has(pageUrl)) continue;
      if (/logout|signout|logoff|externallogins/i.test(pageUrl)) {
        visited.set(pageUrl, { skipped: "logout-url" });
        continue;
      }
      // JSFリソース(画像/css/jsなど)はページでなくアセット → 巡回対象外
      if (/javax\.faces\.resource/i.test(pageUrl)) {
        visited.set(pageUrl, { skipped: "jsf-asset" });
        continue;
      }
      if (/popupWindow\.xhtml/i.test(pageUrl)) {
        visited.set(pageUrl, { skipped: "popup-launcher" });
        continue;
      }

      pageIndex++;
      currentPageIndex = pageIndex;
      visited.set(pageUrl, { pageIndex, inputUrl: sanitizeUrl(pageUrl) });

      let finalUrl = null;
      let title = null;
      try {
        await page.goto(pageUrl, { waitUntil: "domcontentloaded", timeout: 45_000 });
        await page.waitForLoadState("networkidle", { timeout: 12_000 }).catch(() => {});
        await page.waitForTimeout(SETTLE_MS);
        finalUrl = page.url();
        if (!isInternal(finalUrl)) {
          console.log(`  → 外部へ流れた (${finalUrl.slice(0, 70)}) → 待機`);
          if (!(await waitForBackInternal())) {
            visited.set(pageUrl, { pageIndex, inputUrl: sanitizeUrl(pageUrl), error: "could-not-return" });
            continue;
          }
          await page.goto(pageUrl, { waitUntil: "domcontentloaded", timeout: 45_000 }).catch(() => {});
          await page.waitForLoadState("networkidle", { timeout: 12_000 }).catch(() => {});
          await page.waitForTimeout(SETTLE_MS);
          finalUrl = page.url();
          if (!isInternal(finalUrl)) {
            visited.set(pageUrl, { pageIndex, inputUrl: sanitizeUrl(pageUrl), error: "external-again" });
            continue;
          }
        }

        title = await page.title().catch(() => null);
        const frameInfos = await collectFromFrames();

        // 新URLをqueueに追加 (href + JS Literals)
        let qpushed = 0;
        for (const fi of frameInfos) {
          for (const h of fi.links) {
            try {
              const u = new URL(h, fi.frameUrl || finalUrl);
              if (!isInternal(u.toString())) continue; // 外部リンク無視
              u.hash = "";
              if (!visited.has(u.toString())) {
                queue.push(u.toString());
                qpushed++;
              }
            } catch {
              /* noop */
            }
          }
          for (const rel of fi.jsUrls) {
            try {
              const abs = rel.startsWith("http") ? new URL(rel) : new URL(rel, SITE_ORIGIN);
              if (!isInternal(abs.toString())) continue;
              abs.hash = "";
              if (!visited.has(abs.toString())) {
                queue.push(abs.toString());
                qpushed++;
              }
            } catch {
              /* noop */
            }
          }
        }
        visited.get(pageUrl).finalUrl = sanitizeUrl(finalUrl);
        visited.get(pageUrl).title = title;
        visited.get(pageUrl).frameCount = frameInfos.filter((f) => f.frameUrl && f.frameUrl !== finalUrl).length;
        visited.get(pageUrl).layout = await collectLayoutMetrics();
        console.log(`[page ${pageIndex}] ${title ?? "(no title)"} ← ${pageUrl.slice(0, 90)}  (+${qpushed} URLs, xhr total: ${counter.xhr})`);
      } catch (e) {
        visited.get(pageUrl).error = String(e).slice(0, 200);
        console.log(`[page ${pageIndex}] ERROR ${pageUrl.slice(0, 80)} ${String(e).slice(0, 120)}`);
      }

      await new Promise((r) => setTimeout(r, BETWEEN_PAGES_MS));
    }
  } finally {
    blocking = false; // 巡回終了で遮断解除 (ログインが使えるように)
  }
  currentPageIndex = -1;
}

const ready = await ensureReadySite();
if (!ready) {
  console.error("タイムアウト: 内部ホストに到達できませんでした。");
  await context.close().catch(() => {});
  process.exit(1);
}
blocking = true;
await menuTraversal();
await crawl();

// --- 集計 ---
const durationMs = Date.now() - startedAt.getTime();
const byKey = new Map();
for (const r of records) {
  let u;
  try {
    u = new URL(r.url);
  } catch {
    continue;
  }
  const key = `${r.method} ${u.hostname}${u.pathname}`;
  if (!byKey.has(key)) {
    byKey.set(key, {
      method: r.method,
      host: u.hostname,
      pathname: u.pathname,
      statuses: new Set(),
      origins: new Set(),
      contentTypes: new Set(),
      jsonShapes: [],
      counts: new Map(),
    });
  }
  const e = byKey.get(key);
  e.statuses.add(r.status ?? null);
  e.origins.add(r.origin ?? "unknown");
  if (r.contentType) e.contentTypes.add(r.contentType.split(";")[0]);
  if (r.jsonShape) e.jsonShapes.push(r.jsonShape);
  if (r.seq != null) e.counts.set(r.seq, (e.counts.get(r.seq) || 0) + 1);
}

const endpoints = Array.from(byKey.values()).map((e) => ({
  method: e.method,
  host: e.host,
  pathname: e.pathname,
  statuses: [...e.statuses].map((s) => (s == null ? "null" : s)),
  origins: [...e.origins],
  contentTypes: [...e.contentTypes],
  sampleJsonShape: e.jsonShapes[0] ?? null,
  shapeCount: e.jsonShapes.length,
  callCount: [...e.counts.values()].reduce((a, b) => a + b, 0),
  involvedPages: e.counts.size,
}));

const pagesList = Array.from(visited.values()).filter((p) => typeof p === "object" && !p.skipped);
const report = {
  meta: {
    startedAt: startedAt.toISOString(),
    durationMs,
    browser: (process.env.KSMPY_BROWSER_EXE || resolveHeliumExecutable()) ? "Helium (Chromium)" : "Chrome for Testing (playwright bundled)",
    extensionPath: EXTENSION_PATH,
    profileDirPath: PROFILE_DIR,
    pagesVisited: pagesList.length,
    xhrRequests: records.length,
    sensitiveMasked: true,
  },
  pages: pagesList,
  endpoints,
  pageErrors,
};

await fsp.mkdir(OUT_DIR, { recursive: true });
await fsp.writeFile(path.join(OUT_DIR, "network.json"), JSON.stringify(report, null, 2));

const topEndpoints = [...endpoints].sort((a, b) => b.callCount - a.callCount).slice(0, 60);
const extCalls = endpoints.filter((e) => e.origins.some((o) => o.startsWith("extension")));
const summaryText = `# K-SMAPY 通信解析サマリ (${startedAt.toLocaleString()})

## 概要
- 巡回ページ数: ${report.meta.pagesVisited} / XHR・fetch 総数: ${report.meta.xhrRequests}
- 所用: ${(durationMs / 1000).toFixed(0)}秒
- 機密ヘッダ・トークン、外部ドメインURLは <省略> マスク済み
- 外部ドメインへの遷移は巡回中遮断 (login.microsoftonline.com は除く)

## 上位 API エンドポイント
| method | host | path | 呼び出し回数 | status | 種別 | 発生源 |
|---|---|---|---|---|---|---|
${topEndpoints
  .map(
    (e) =>
      `| ${e.method} | ${e.host} | \`${e.pathname}\` | ${e.callCount} | ${e.statuses.join(",")} | ${e.contentTypes.join(",") || "n/a"} | ${e.origins.join(",")} |`
  )
  .join("\n")}

## 拡張 (service worker) 発の呼び出し
${
  extCalls.length
    ? extCalls.map((e) => `- \`${e.method} ${e.hostname || e.host}${e.pathname}\` (${e.callCount}回)`).join("\n")
    : "(なし: 拡張(service worker)自身の呼び出しは検出されませんでした)"
}

## 巡回ページ一覧
${
  pagesList
    .map(
      (p) =>
        `- ${p.title ?? "(no title)"} — \`${p.finalUrl ?? p.inputUrl ?? "?"}\`${p.error ? ` ⚠ ${p.error}` : `${p.frameCount ? ` (frames: ${p.frameCount})` : ""}`}`
    )
    .join("\n")
}

## レイアウト観測 (主要ボックス数 / アイコン数)
${
  pagesList
    .filter((p) => p.layout?.boxes?.length)
    .map((p) => {
      const boxSummary = p.layout.boxes.map((b) => `${b.sel}:${b.w}x${b.h}`).slice(0, 8).join(", ");
      const icons = p.layout.iconCounts || {};
      return `- **${p.title ?? p.finalUrl ?? "?"}**: \`headerBtn=${icons.headerBtn ?? 0}, infoBtn=${icons.infoBtn ?? 0}, fa=${icons.faIcons ?? 0}, tables=${icons.tables ?? 0}\` (${boxSummary})`;
    })
    .join("\n") || "(なし)"
}

## pageErrors (拡張子等のエラー)
${
  pageErrors.length
    ? pageErrors.slice(0, 50).map((e) => `- [page ${e.seq}] ${e.message}`).join("\n")
    : "(なし)"
}
`;

await fsp.writeFile(path.join(OUT_DIR, "summary.md"), summaryText);

await context.close().catch(() => {});
console.log(`\n✅ recon 完了: ${OUT_DIR}`);
console.log(`   pages=${report.meta.pagesVisited}, xhr records=${records.length}`);
process.exit(0);
