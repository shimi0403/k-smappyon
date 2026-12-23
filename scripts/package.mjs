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

const proConfigPath = path.join(root, "config", "pro.local.json");
const proConfig = fs.existsSync(proConfigPath)
  ? JSON.parse(fs.readFileSync(proConfigPath, "utf8"))
  : null;
if (isProBuild) {
  if (!proConfig) {
    throw new Error("Pro 版ビルドには config/pro.local.json が必要です（provider, boothVerifyEndpoint, purchaseUrl, hostPermission）");
  }
  if (!proConfig?.provider || !/^https:\/\/[^\s]+$/i.test(String(proConfig.boothVerifyEndpoint || ""))) {
    throw new Error("config/pro.local.json の provider / boothVerifyEndpoint が不正です");
  }
}
// 通常packも必ずゲート有効な設定でステージする (provider: "none" の全機能開放zipを出さない)。
// pro.local.json があればその設定 (booth_worker) を、無ければ unconfigured (プレビュー限定) を適用する。
const effectiveConfig = proConfig || {
  provider: "unconfigured",
  lemonSqueezyStoreId: "",
  boothVerifyEndpoint: "",
  purchaseUrl: ""
};

const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), "k-smappyon-pro-"));
try {
  fs.cpSync(path.join(root, "manifest.json"), path.join(stageDir, "manifest.json"));
  fs.cpSync(path.join(root, "src"), path.join(stageDir, "src"), { recursive: true });
  fs.cpSync(path.join(root, "icons"), path.join(stageDir, "icons"), { recursive: true });

  const stagedManifestPath = path.join(stageDir, "manifest.json");
  const stagedManifest = JSON.parse(fs.readFileSync(stagedManifestPath, "utf8"));
  const hostPerm = isProBuild ? String(proConfig.hostPermission || "").trim() : "";
  if (hostPerm) {
    const perms = Array.isArray(stagedManifest.host_permissions) ? stagedManifest.host_permissions : [];
    if (!perms.includes(hostPerm)) perms.push(hostPerm);
    stagedManifest.host_permissions = perms;
  }
  fs.writeFileSync(stagedManifestPath, `${JSON.stringify(stagedManifest, null, 2)}\n`, "utf8");

  const legacyCutoffLiteral = effectiveConfig.legacyCutoffAt
    ? JSON.stringify(String(effectiveConfig.legacyCutoffAt))
    : "DEFAULT_LEGACY_CUTOFF_AT";
  const replacementConfig = `  const DEFAULT_CONFIG = Object.freeze({
    provider: ${JSON.stringify(String(effectiveConfig.provider))}, // "none" | "unconfigured" | "lemonsqueezy" | "booth_worker"
    lemonSqueezyStoreId: ${JSON.stringify(String(effectiveConfig.lemonSqueezyStoreId || ""))},
    boothVerifyEndpoint: ${JSON.stringify(String(effectiveConfig.boothVerifyEndpoint || ""))},
    purchaseUrl: ${JSON.stringify(String(effectiveConfig.purchaseUrl || ""))},
    proFeatures: Object.freeze([
      PRO_FEATURE_IDS.customTheme,
      PRO_FEATURE_IDS.customBg,
      PRO_FEATURE_IDS.dashboard
    ]),
    cacheGraceMs: 7 * 24 * 60 * 60 * 1000,
    legacyCutoffAt: ${legacyCutoffLiteral}
  });`;
  const configPattern = /  const DEFAULT_CONFIG = Object\.freeze\(\{[\s\S]*?\n  \}\);/;
  for (const rel of [["src", "shared", "license_gate.js"]]) {
    const targetPath = path.join(stageDir, ...rel);
    if (!fs.existsSync(targetPath)) continue;
    const src = fs.readFileSync(targetPath, "utf8");
    if (!configPattern.test(src)) {
      throw new Error(`${rel.join("/")} の DEFAULT_CONFIG ブロックが見つかりません`);
    }
    fs.writeFileSync(targetPath, src.replace(configPattern, replacementConfig), "utf8");
  }

  createZip(stageDir, dest);
  console.log(`packed: dist/${path.basename(dest)}`);
} finally {
  fs.rmSync(stageDir, { recursive: true, force: true });
}
