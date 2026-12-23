// 通常pack (ストア提出用) のzipがProゲート付きであることの回帰テスト。
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(root, "..");

test("npm run pack のzipは provider!=none かつ proFeatures 有効 (Proが無料で常時適用できない)", { skip: process.platform !== "win32" }, (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "k-smappyon-pack-test-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  // 必要ファイルだけを一時ツリーへ複製 (config/pro.local.json は複製しない = 未設定環境を再現)
  for (const rel of ["manifest.json"]) {
    fs.copyFileSync(path.join(repoRoot, rel), path.join(tmp, rel));
  }
  fs.cpSync(path.join(repoRoot, "src"), path.join(tmp, "src"), { recursive: true });
  fs.cpSync(path.join(repoRoot, "icons"), path.join(tmp, "icons"), { recursive: true });
  fs.mkdirSync(path.join(tmp, "scripts"), { recursive: true });
  fs.copyFileSync(path.join(repoRoot, "scripts", "package.mjs"), path.join(tmp, "scripts", "package.mjs"));

  execFileSync(process.execPath, [path.join(tmp, "scripts", "package.mjs")], { cwd: tmp, stdio: "pipe" });

  const version = JSON.parse(fs.readFileSync(path.join(tmp, "manifest.json"), "utf8")).version;
  const zipPath = path.join(tmp, "dist", `k-smappyon-${version}.zip`);
  assert.equal(fs.existsSync(zipPath), true, "通常packのzipが生成されること");

  const outDir = path.join(tmp, "out");
  fs.mkdirSync(outDir, { recursive: true });
  execFileSync("tar", ["-xf", zipPath, "-C", outDir], { stdio: "pipe" });

  const licenseSrc = fs.readFileSync(path.join(outDir, "src", "shared", "license_gate.js"), "utf8");
  const provider = licenseSrc.match(/provider:\s*"([^"]+)"/)?.[1] || "";
  assert.notEqual(provider, "none", "ストアzipのproviderがnone (全機能無料開放) になっていないこと");
  const proFeatures = licenseSrc.match(/proFeatures:\s*Object\.freeze\(\[([^\]]*)\]\)/)?.[1] || "";
  assert.ok(proFeatures.trim().length > 0, "ストアzipでPro機能がゲート対象として設定されていること");

  const topLevel = fs.readdirSync(outDir).sort();
  assert.deepEqual(topLevel, ["icons", "manifest.json", "src"], "zip直下はmanifest/src/iconsのみであること");
});
