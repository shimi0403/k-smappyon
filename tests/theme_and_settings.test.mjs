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

// 2026-10-23 配布プリセット (constants.startupPreset20261023) を既定値に採用したため現行はfalse
check("modernUiEnabled 既定はfalse (配布プリセット)", defaults.modernUiEnabled, false);
check("themeMode 既定はsystem", defaults.themeMode, "system");
check("themeMode の正規値集合", ["light", "dark", "system"].includes(defaults.themeMode), true);
check("lockedVisibleSettingKeys は新規キーを含まない (切替が効く)", globalThis.UnipaExt.constants.lockedVisibleSettingKeys.includes("modernUiEnabled"), false);

// 配布プリセットのキーはすべて既定値に存在すること (廃止キーを復活させない)
const unknownPresetKeys = Object.keys(globalThis.UnipaExt.constants.startupPreset20261023 || {})
  .filter((key) => !(key in defaults));
check("配布プリセットに廃止キーを含まない", unknownPresetKeys.length, 0);
check("プリセット値と既定値は一致", Object.entries(globalThis.UnipaExt.constants.startupPreset20261023 || {})
  .every(([key, value]) => defaults[key] === value), true);

console.log(failures ? `${failures} failed` : "all passed");
process.exitCode = failures ? 1 : 0;
