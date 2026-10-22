// スマートモード と 「設定の固定」 の計算テスト (computeSmartSettings)。
// 期待:
//  - スマートモードONで 重要タブ統合=ON / 学習ダッシュボード=OFF / サブポータル削除=OFF
//  - スマートモードで他設定をロックしない (変更できる)
//  - 「設定の固定」は入力のロックだけ (値は変えない)
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(fileURLToPath(import.meta.url));

globalThis.UnipaExt = {};
new Function(readFileSync(path.join(root, "..", "src", "shared", "constants.js"), "utf8"))();
new Function(readFileSync(path.join(root, "..", "src", "shared", "utils.js"), "utf8"))();

const { defaults, lockedVisibleSettingKeys } = globalThis.UnipaExt.constants;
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

// 1) スマートモードをONにすると 重要タブ統合=ON / ダッシュボード=OFF / サブポータル削除=OFF
const on = computeSmartSettings({ stored: base, defaults, smartMode: true });
check("スマートモードONで 重要タブ統合がON", on.next.portalConsolidationEnabled, true);
check("スマートモードONで 学習ダッシュボードがOFF", on.next.dashboardEnabled, false);
check("スマートモードONで サブポータルの削除がOFF", on.next.portalCleanupEnabled, false);
check("スマートモードONで 3件は forced に入る", Object.keys(on.forced).length, 3);
check("スマートモードONの切替時だけスナップショットを作る", Boolean(on.snapshotData), true);
check("スナップショットに元の値が入る", on.snapshotData?.values?.dashboardEnabled, true);

// 2) スマートモードONでも 他の設定はロックしない (変更できる)
check("スマートモードONで ロックなし", (on.lockedKeys || []).length, 0);
check("スマートモードONで ダッシュボードはロックされない", (on.lockedKeys || []).includes("dashboardEnabled"), false);
check("スマートモードONで 統合はロックされない", (on.lockedKeys || []).includes("portalConsolidationEnabled"), false);

// 3) 「設定の固定」ONのときだけ 公式の表示トグルの入力がロックされる (値は変えない)
const locked = computeSmartSettings({
  stored: { ...base, lockOfficialSettings: true, lockResetMigrated: true, showTopMenuCommon: false },
  defaults
});
check("設定の固定ONで 公式表示がロックされる", (locked.lockedKeys || []).includes("showTopMenuCommon"), true);
check("設定の固定ONで 値は変えない", locked.next.showTopMenuCommon, false);
check("設定の固定ONで ダッシュボードはロックされない", (locked.lockedKeys || []).includes("dashboardEnabled"), false);
check("設定の固定ONで 統合はロックされない", (locked.lockedKeys || []).includes("portalConsolidationEnabled"), false);
check("設定の固定OFFでは ロックされない", (computeSmartSettings({ stored: base, defaults }).lockedKeys || []).length, 0);
check("設定の固定OFFでも スマートモードは有効", computeSmartSettings({ stored: { ...base, smartModeEnabled: true }, defaults }).next.smartModeEnabled, true);
check("ロック対象は lockedVisibleSettingKeys だけ", (locked.lockedKeys || []).every((key) => lockedVisibleSettingKeys.includes(key)), true);

// 4) スマートモードOFFで 方針を戻す (スナップショット復元)
const off = computeSmartSettings({
  stored: { ...base, smartModeEnabled: true, portalConsolidationEnabled: true, dashboardEnabled: false, portalCleanupEnabled: false },
  defaults,
  smartMode: false,
  snapshot: on.snapshotData
});
check("スマートモードOFFで 統合が元に戻る", off.next.portalConsolidationEnabled, false);
check("スマートモードOFFで ダッシュボードが元に戻る", off.next.dashboardEnabled, true);
check("スマートモードOFFで サブポータル削除が元に戻る", off.next.portalCleanupEnabled, true);
check("スマートモードOFFで スナップショットを削除", off.snapshotRemove, true);
check("スマートモードOFFで 復元キーに3件入る", off.restoredKeys.length, 3);

// 5) 旧仕様の移行: 一度だけ方針を適用し、以後はユーザーの選択に従う
const migrated = computeSmartSettings({ stored: { ...base, smartModeEnabled: true }, defaults });
check("移行時 統合がON", migrated.next.portalConsolidationEnabled, true);
check("移行時 ダッシュボードがOFF", migrated.next.dashboardEnabled, false);
check("移行時 サブポータル削除がOFF", migrated.next.portalCleanupEnabled, false);
check("移行フラグが立つ", migrated.next.smartModePresetMigrated, true);
const afterMigrate = computeSmartSettings({
  stored: { ...base, smartModeEnabled: true, smartModePresetMigrated: true, dashboardEnabled: true, portalCleanupEnabled: true },
  defaults
});
check("移行後はユーザーの選択を尊重 (ダッシュボード)", afterMigrate.next.dashboardEnabled, true);
check("移行後はユーザーの選択を尊重 (削除)", afterMigrate.next.portalCleanupEnabled, true);

// 6) 旧仕様が書き込んだ「設定の固定=true」を一度だけ解除する (ロックが解除される)
const staleLock = computeSmartSettings({ stored: { ...base, smartModeEnabled: false, lockOfficialSettings: true }, defaults });
check("旧仕様の固定ONは解除される", staleLock.next.lockOfficialSettings, false);
check("解除フラグが立つ", staleLock.next.lockResetMigrated, true);
check("解除後はロックされない", (staleLock.lockedKeys || []).length, 0);
const afterLockReset = computeSmartSettings({
  stored: { ...base, lockOfficialSettings: false, lockResetMigrated: true },
  defaults
});
check("解除後はユーザーの選択を尊重", afterLockReset.next.lockOfficialSettings, false);
const userLocked = computeSmartSettings({
  stored: { ...base, lockOfficialSettings: true, lockResetMigrated: true },
  defaults
});
check("移行後は「設定の固定」トグルが効く", userLocked.next.lockOfficialSettings, true);
check("「設定の固定」ONならロックされる", (userLocked.lockedKeys || []).length > 0, true);

// 7) 配布プリセット (startupPreset20261023): 更新後1回だけユーザーの値を無視して上書きする
const forced = { modernUiEnabled: true, materialBulkDownloadEnabled: false, dashboardShowNotices: true, dashboardEnabled: true };
check("プリセット適用で値が上書きされる", globalThis.UnipaExt.utils.applyStartupPreset(forced, defaults), true);
check("プリセットで modernUiEnabled が配布値になる", forced.modernUiEnabled, false);
check("プリセットで materialBulkDownloadEnabled が配布値になる", forced.materialBulkDownloadEnabled, true);
check("プリセットで dashboardShowNotices が配布値になる", forced.dashboardShowNotices, false);
check("プリセットで dashboardEnabled が配布値になる (無視して上書き)", forced.dashboardEnabled, false);
check("適用フラグが立つ", forced.startupPreset20261023Migrated, true);

// 8) 2回目は適用しない (以後はユーザーの設定を尊重する)
const userChanged = { startupPreset20261023Migrated: true, modernUiEnabled: true, dashboardEnabled: true };
check("2回目は適用しない", globalThis.UnipaExt.utils.applyStartupPreset(userChanged, defaults), false);
check("2回目の modernUiEnabled はユーザーの値", userChanged.modernUiEnabled, true);
check("2回目の dashboardEnabled はユーザーの値", userChanged.dashboardEnabled, true);

console.log(failures ? `${failures} failed` : "all passed");
process.exitCode = failures ? 1 : 0;
