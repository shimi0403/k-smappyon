// constants.js 設定キーの増分テスト (MD3テーマ/取得ポーリング)。node実行のみで動く。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(fileURLToPath(import.meta.url));

globalThis.UnipaExt = {};

const code = readFileSync(path.join(root, "..", "src", "shared", "constants.js"), "utf8");
new Function(code)();

const { defaults } = globalThis.UnipaExt.constants;

let failures = 0;
function check(name, actual, expected) {
  const ok = actual === expected;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : ` (actual=${String(actual)} / expected=${String(expected)})`}`);
}

check("modernUiEnabled 既定はtrue", defaults.modernUiEnabled, true);
check("themeMode 既定はsystem", defaults.themeMode, "system");
check("deadlineScanIntervalMinutes 既定は10", defaults.deadlineScanIntervalMinutes, 10);
check("lockedVisibleSettings は新規キーを含まない (切替が効く)", "modernUiEnabled" in globalThis.UnipaExt.constants.lockedVisibleSettings, false);
check("themeMode の正規値集合", ["light", "dark", "system"].includes(defaults.themeMode), true);

console.log(failures ? `${failures} failed` : "all passed");
process.exitCode = failures ? 1 : 0;
