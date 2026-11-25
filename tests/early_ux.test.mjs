// early_ux.js (設定スナップショット) のオフラインテスト。node実行のみで動く。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(fileURLToPath(import.meta.url));

// node には sessionStorage / localStorage が無いのでスタブを置く
const store = new Map();
globalThis.sessionStorage = {
  getItem: (key) => (store.has(key) ? store.get(key) : null),
  setItem: (key, value) => store.set(key, String(value)),
  removeItem: (key) => store.delete(key)
};
const localStore = new Map();
globalThis.localStorage = {
  getItem: (key) => (localStore.has(key) ? localStore.get(key) : null),
  setItem: (key, value) => localStore.set(key, String(value)),
  removeItem: (key) => localStore.delete(key)
};

globalThis.UnipaExt = {};

const code = readFileSync(path.join(root, "..", "src", "content", "early_ux.js"), "utf8");
new Function(code)();

const earlyUx = globalThis.UnipaExt.earlyUx;

let failures = 0;
function check(name, actual, expected) {
  const ok = actual === expected;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : ` (actual=${String(actual)} / expected=${String(expected)})`}`);
}

// スナップショット未設定時は空 (既定値で先行適用)
check("未設定なら空スナップショット", JSON.stringify(earlyUx.readSnapshot()), "{}");

// 必要な設定だけ保存される
earlyUx.writeSnapshot({
  extensionEnabled: true,
  replaceHeaderLogoEnabled: false,
  showHeaderActionButtons: true,
  courseColorCodingEnabled: false,
  unrelatedKey: "ignored"
});
const snapshot = earlyUx.readSnapshot();
check("extensionEnabled が保存される", snapshot.extensionEnabled, true);
check("replaceHeaderLogoEnabled が保存される", snapshot.replaceHeaderLogoEnabled, false);
check("courseColorCodingEnabled が保存される", snapshot.courseColorCodingEnabled, false);
check("無関係なキーは保存されない", "unrelatedKey" in snapshot, false);

// 拡張無効も保存される (次のページで早期適用を止めるため)
earlyUx.writeSnapshot({ extensionEnabled: false });
check("無効フラグも保存される", earlyUx.readSnapshot().extensionEnabled, false);
check("上書きされる", earlyUx.readSnapshot().replaceHeaderLogoEnabled, undefined);

// スナップショットは localStorage (タブ跨ぎ) → sessionStorage の順で読む
earlyUx.writeSnapshot({ themeMode: "dark", extensionEnabled: true });
check("localStorage に保存される (タブ跨ぎ用)", (localStore.get("unipa.early.settings") || "").includes("dark"), true);
check("localStorage 優先で読む", earlyUx.readSnapshot().themeMode, "dark");

// 不正値は検証で弾かれる (サイト側のJSが書き換えても状態が壊れない)
localStore.set("unipa.early.settings", JSON.stringify({ themeMode: "evil", extensionEnabled: "yes", monospaceFontEnabled: true, portalLessonColumns: 99, portalLessonBoxEnabled: false }));
const sanitized = earlyUx.readSnapshot();
check("不正な themeMode は捨てる", sanitized.themeMode, undefined);
check("文字列の extensionEnabled は捨てる", sanitized.extensionEnabled, undefined);
check("範囲外の portalLessonColumns は捨てる", sanitized.portalLessonColumns, undefined);
check("正常な portalLessonBoxEnabled は残す", sanitized.portalLessonBoxEnabled, false);
check("正常な値だけ残す", sanitized.monospaceFontEnabled, true);

earlyUx.writeSnapshot({ portalLessonBoxEnabled: true, portalLessonColumns: 6 });
const lessonSnap = earlyUx.readSnapshot();
check("portalLessonColumns (1..10) は保存される", lessonSnap.portalLessonColumns, 6);
check("portalLessonBoxEnabled=true は保存される", lessonSnap.portalLessonBoxEnabled, true);

console.log(failures ? `${failures} failed` : "all passed");
process.exitCode = failures ? 1 : 0;
