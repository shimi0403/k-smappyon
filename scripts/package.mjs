// 配布用パッケージ作成:
// - 通常 (npm run pack): manifest.json + src/ + icons/ を dist/k-smappyon-<version>.zip へ
// - Pro 版 (npm run pack:pro / --pro): config/pro.local.json を一時ディレクトリのみへ適用し dist/k-smappyon-<version>-pro.zip へ
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const isProBuild = process.argv.includes("--pro");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
if ("key" in manifest) {
  throw new Error("manifest.json に秘密鍵/公開鍵フィールド (key) が含まれているため中断しました");
}

const version = manifest.version;
const distDir = path.join(root, "dist");
const dest = path.join(distDir, isProBuild ? `k-smappyon-${version}-pro.zip` : `k-smappyon-${version}.zip`);

fs.mkdirSync(distDir, { recursive: true });
fs.rmSync(dest, { force: true });

function createZip(cwdDir, destZip) {
  if (process.platform === "win32") {
    const destLiteral = `'${destZip.replace(/'/g, "''")}'`;
    execFileSync("powershell", [
      "-NoProfile",
      "-Command",
      `$ProgressPreference = 'SilentlyContinue'; Compress-Archive -Force -Path manifest.json,src,icons -DestinationPath ${destLiteral}`
    ], { cwd: cwdDir, stdio: "inherit" });
    return;
  }
  execFileSync("zip", ["-qr", destZip, "manifest.json", "src", "icons"], { cwd: cwdDir, stdio: "inherit" });
}

if (!isProBuild) {
  createZip(root, dest);
  console.log(`packed: dist/k-smappyon-${version}.zip`);
  process.exit(0);
}

const proConfigPath = path.join(root, "config", "pro.local.json");
if (!fs.existsSync(proConfigPath)) {
  throw new Error("Pro 版ビルドには config/pro.local.json が必要です（provider, boothVerifyEndpoint, purchaseUrl, hostPermission）");
}
const proConfig = JSON.parse(fs.readFileSync(proConfigPath, "utf8"));
if (!proConfig?.provider || !/^https:\/\/[^\s]+$/i.test(String(proConfig.boothVerifyEndpoint || ""))) {
  throw new Error("config/pro.local.json の provider / boothVerifyEndpoint が不正です");
}

const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), "k-smappyon-pro-"));
try {
  fs.cpSync(path.join(root, "manifest.json"), path.join(stageDir, "manifest.json"));
  fs.cpSync(path.join(root, "src"), path.join(stageDir, "src"), { recursive: true });
  fs.cpSync(path.join(root, "icons"), path.join(stageDir, "icons"), { recursive: true });

  const stagedManifestPath = path.join(stageDir, "manifest.json");
  const stagedManifest = JSON.parse(fs.readFileSync(stagedManifestPath, "utf8"));
  const hostPerm = String(proConfig.hostPermission || "").trim();
  if (hostPerm) {
    const perms = Array.isArray(stagedManifest.host_permissions) ? stagedManifest.host_permissions : [];
    if (!perms.includes(hostPerm)) perms.push(hostPerm);
    stagedManifest.host_permissions = perms;
  }
  fs.writeFileSync(stagedManifestPath, `${JSON.stringify(stagedManifest, null, 2)}\n`, "utf8");

  const stagedLicensePath = path.join(stageDir, "src", "shared", "license.js");
  const licenseSrc = fs.readFileSync(stagedLicensePath, "utf8");
  const legacyCutoffLiteral = proConfig.legacyCutoffAt
    ? JSON.stringify(String(proConfig.legacyCutoffAt))
    : "DEFAULT_LEGACY_CUTOFF_AT";
  const replacementConfig = `  const DEFAULT_CONFIG = Object.freeze({
    provider: ${JSON.stringify(String(proConfig.provider))}, // "none" | "unconfigured" | "lemonsqueezy" | "booth_worker"
    lemonSqueezyStoreId: ${JSON.stringify(String(proConfig.lemonSqueezyStoreId || ""))},
    boothVerifyEndpoint: ${JSON.stringify(String(proConfig.boothVerifyEndpoint || ""))},
    purchaseUrl: ${JSON.stringify(String(proConfig.purchaseUrl || ""))},
    proFeatures: Object.freeze([
      PRO_FEATURE_IDS.customTheme,
      PRO_FEATURE_IDS.customBg,
      PRO_FEATURE_IDS.dashboard
    ]),
    cacheGraceMs: 7 * 24 * 60 * 60 * 1000,
    legacyCutoffAt: ${legacyCutoffLiteral}
  });`;
  const configPattern = /  const DEFAULT_CONFIG = Object\.freeze\(\{[\s\S]*?\n  \}\);/;
  if (!configPattern.test(licenseSrc)) {
    throw new Error("src/shared/license.js の DEFAULT_CONFIG ブロックが見つかりません");
  }
  fs.writeFileSync(stagedLicensePath, licenseSrc.replace(configPattern, replacementConfig), "utf8");

  createZip(stageDir, dest);
  console.log(`packed: dist/k-smappyon-${version}-pro.zip`);
} finally {
  fs.rmSync(stageDir, { recursive: true, force: true });
}
