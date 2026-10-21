// Google Chrome と k-smappyon 拡張を Playwright で起動する共通ヘルパ。
// プロファイル(.pw-profile/)はテスト専用: 初回 npm run e2e:login で手動ログインすると
// 以降のセッション(cookie 等)が保存され、テストはログイン済みで走る。
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../");

/** 拡張ルート(manifest.json のある場所) = このリポジ直下 */
export const EXTENSION_PATH = projectRoot;

/** テスト専用 persistent プロファイル(実ブラウザのプロファイルには触れない) */
export const PROFILE_DIR = path.join(projectRoot, ".pw-profile");

/**
 * 起動するブラウザ:
 * - 既定: Playwright 同梱の Chrome for Testing (--load-extension が確実に効くビルド)
 * - 環境変数 KSMPY_BROWSER_EXE を指定するとその実行ファイルを直接使う
 *   (例: Google Chrome 本体 ...Google\Chrome\Application\chrome.exe
 *        Brave Origin   ...Brave-Origin\Application\brave.exe)
 *   ※ただし branded ビルド(Google/Brave公式)は --load-extension を無視するため
 *     拡張が読み込めない。拡張テスト用途では同梱ビルドを推奨。
 */
function browserOptions() {
  const exe = process.env.KSMPY_BROWSER_EXE;
  if (exe) return { executablePath: exe };
  return {}; // 同梱の Chrome for Testing を使う
}

/** テスト対象サイト。環境変数 KSMPY_URL で上書き */
export const SITE_URL = process.env.KSMPY_URL ?? "https://ksmapy.kokugakuin.ac.jp/";

/**
 * 拡張を読み込んだ状態でブラウザを起動し、persistent context を返す。
 * headed (headless: false) が既定: 拡張の service worker と手動ログイン両方に必要。
 * extraExtensionPaths: 検証用に併用する別拡張 (例: Dark Reader の unpacked) を渡す。
 */
export async function launchBrowser({ headless = false, extraExtensionPaths = [] } = {}) {
  fs.mkdirSync(PROFILE_DIR, { recursive: true });

  const extensionPaths = [EXTENSION_PATH, ...extraExtensionPaths.map((p) => path.resolve(p))];
  const joined = extensionPaths.join(",");
  const context = await chromium.launchPersistentContext(PROFILE_DIR, {
    ...browserOptions(),
    headless,
    viewport: null, // 実ウィンドウサイズ(手動ログインしやすい)
    args: [
      `--disable-extensions-except=${joined}`,
      `--load-extension=${joined}`,
    ],
  });
  return context;
}

/** MV3 service worker が動いているか確認(既存 or 10秒以内の起動を待つ) */
export async function waitForServiceWorker(context, timeout = 10000) {
  const existing = context.serviceWorkers();
  if (existing.length > 0) return existing[0];
  return context.waitForEvent("serviceworker", { timeout }).catch(() => null);
}

