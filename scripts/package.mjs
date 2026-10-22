// 配布用パッケージ作成: manifest.json + src/ + icons/ を dist/k-smappyon-<version>.zip へ (npm run pack)
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const version = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8")).version;
const distDir = path.join(root, "dist");
const dest = path.join(distDir, `k-smappyon-${version}.zip`);

fs.mkdirSync(distDir, { recursive: true });
fs.rmSync(dest, { force: true });

// zip 直下に manifest.json が来る形 (拡張機能の「reading パッケージ」と
// Chrome Web Store のアップロードの両方の要件)。
// src/ と icons/ は丸ごと入れる (manifest が参照する一式+未参照の表示用アイコン)。
// パスに空白が無い前提のリポ直下のため、PowerShell の単一引用符で包むだけで安全。
const destLiteral = `'${dest}'`;
execFileSync("powershell", [
  "-NoProfile",
  "-Command",
  `Compress-Archive -Force -Path manifest.json,src,icons -DestinationPath ${destLiteral}`
], { cwd: root, stdio: "inherit" });

console.log(`packed: dist/k-smappyon-${version}.zip`);
