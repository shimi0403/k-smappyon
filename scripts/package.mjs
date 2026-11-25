// 配布用パッケージ作成: manifest.json + src/ + icons/ を dist/k-smappyon-<version>.zip へ (npm run pack)
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
if ("key" in manifest) {
  throw new Error("manifest.json に秘密鍵/公開鍵フィールド (key) が含まれているため中断しました");
}
const version = manifest.version;
const distDir = path.join(root, "dist");
const dest = path.join(distDir, `k-smappyon-${version}.zip`);

fs.mkdirSync(distDir, { recursive: true });
fs.rmSync(dest, { force: true });

// zip 直下に manifest.json が来る形 (Chrome Web Store / 展開パッケージ両要件)。
const destLiteral = `'${dest.replace(/'/g, "''")}'`;
execFileSync("powershell", [
  "-NoProfile",
  "-Command",
  `$ProgressPreference = 'SilentlyContinue'; Compress-Archive -Force -Path manifest.json,src,icons -DestinationPath ${destLiteral}`
], { cwd: root, stdio: "inherit" });

console.log(`packed: dist/k-smappyon-${version}.zip`);
