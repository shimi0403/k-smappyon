// Helium (Chromium) と k-smappyon 拡張を Playwright で起動する共通ヘルパ。
// プロファイル(.pw-profile/)はテスト専用: 初回 npm run e2e:login で手動ログインすると
// 以降のセッション(cookie 等)が保存され、実サイト確認もログイン済みで走る。
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../");

/** 拡張ルート(manifest.json のある場所) = このリポジ直下 */
export const EXTENSION_PATH = projectRoot;

/** テスト専用 persistent プロファイル(実ブラウザのプロファイルには触れない) */
export const PROFILE_DIR = path.join(projectRoot, ".pw-profile");

/** ローカルにインストールされた Helium 実行ファイルを検出する */
export function resolveHeliumExecutable() {
  const candidates = [
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "imput", "Helium", "Application", "chrome.exe"),
    process.env.USERPROFILE && path.join(process.env.USERPROFILE, "AppData", "Local", "imput", "Helium", "Application", "chrome.exe")
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p)) || "";
}

/**
 * 起動するブラウザ:
 * - 環境変数 KSMPY_BROWSER_EXE を指定するとその実行ファイルを最優先で使う
 * - 既定: ローカルの Helium (存在する場合) → 無ければ Playwright 同梱 Chromium
 */
function browserOptions() {
  const exe = process.env.KSMPY_BROWSER_EXE;
  if (exe) return { executablePath: exe };
  const heliumExe = resolveHeliumExecutable();
  if (heliumExe) return { executablePath: heliumExe };
  return {};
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
  // 同バージョンの unpacked 更新時に古い SW スクリプトキャッシュが残るのを防ぐ
  // (ScriptCache のみ消すと Database と不整合になり Chromium が SW 登録を破棄するためペアで消す)
  fs.rmSync(path.join(PROFILE_DIR, "Default", "Service Worker"), { recursive: true, force: true });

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

