// スマートモード と 「設定の固定」 の計算テスト (computeSmartSettings)。
// 期待: スマートモードは 重要タブ統合 だけを切り替え、他の設定を固定しない。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(fileURLToPath(import.meta.url));

globalThis.UnipaExt = {};
new Function(readFileSync(path.join(root, "..", "src", "shared", "constants.js"), "utf8"))();
new Function(readFileSync(path.join(root, "..", "src", "shared", "utils.js"), "utf8"))();

const { defaults } = globalThis.UnipaExt.constants;
const { computeSmartSettings } = globalThis.UnipaExt.utils;

let failures = 0;
function check(name, actual, expected) {
  const ok = actual === expected;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : ` (actual=${String(actual)} / expected=${String(expected)})`}`);
}

const base = {
  smartModeEnabled: false,
  lockOfficialSettings: false,
  portalConsolidationEnabled: false,
  dashboardEnabled: true,
  portalCleanupEnabled: true
};

// 1) スマートモードをONにすると 重要タブに課題・アンケートを統合する
const on = computeSmartSettings({ stored: base, defaults, smartMode: true });
check("スマートモードONで 重要タブ統合がON", on.next.portalConsolidationEnabled, true);
check("スマートモードONで forced に統合が入る", on.forced?.portalConsolidationEnabled, true);
check("スマートモードONの切替時だけスナップショットを作る", Boolean(on.snapshotData), true);
check("スナップショットに統合の元値が入る", on.snapshotData?.values?.portalConsolidationEnabled, false);

// 2) スマートモードONでも 他の設定は固定しない (変更できる)
check("スマートモードONで 固定nothing", Object.keys(on.locked).length, 0);
check("スマートモードONで ダッシュボードは固定されない", "dashboardEnabled" in on.locked, false);
check("スマートモードONで サブポータル削除は固定されない", "portalCleanupEnabled" in on.locked, false);
check("スマートモードONで 統合トグルも固定されない", "portalConsolidationEnabled" in on.locked, false);

// 3) 「設定の固定」ONのときだけ 公式の表示トグルが固定される
const locked = computeSmartSettings({ stored: { ...base, lockOfficialSettings: true }, defaults });
check("設定の固定ONで 公式表示が固定される", locked.locked.showTopMenuCommon, true);
check("設定の固定ONで ダッシュボードは固定されない", "dashboardEnabled" in locked.locked, false);
check("設定の固定ONで 統合は固定されない", "portalConsolidationEnabled" in locked.locked, false);
check("設定の固定OFFでは 固定されない", Object.keys(computeSmartSettings({ stored: base, defaults }).locked).length, 0);
check("設定の固定OFFでも スマートモードは有効", computeSmartSettings({ stored: { ...base, smartModeEnabled: true }, defaults }).next.smartModeEnabled, true);

// 4) スマートモードOFFで 統合の元値に戻る (スナップショット復元)
const off = computeSmartSettings({
  stored: { ...base, smartModeEnabled: true, portalConsolidationEnabled: true },
  defaults,
  smartMode: false,
  snapshot: on.snapshotData
});
check("スマートモードOFFで 統合が元に戻る", off.next.portalConsolidationEnabled, false);
check("スマートモードOFFで スナップショットを削除", off.snapshotRemove, true);
check("スマートモードOFFで 復元キーに統合が入る", off.restoredKeys.includes("portalConsolidationEnabled"), true);

// 5) 設定の固定ONでも スマートモード切替で他値が巻き戻らない
const lockedOn = computeSmartSettings({
  stored: { ...base, smartModeEnabled: true, lockOfficialSettings: true, showTopMenuCommon: true },
  defaults,
  smartMode: false,
  snapshot: { values: { portalConsolidationEnabled: false, showTopMenuCommon: false }, savedAt: "" }
});
check("スマートモードOFFで 固定中トグルの値は書き換えない", lockedOn.next.showTopMenuCommon, true);

console.log(failures ? `${failures} failed` : "all passed");
process.exitCode = failures ? 1 : 0;
