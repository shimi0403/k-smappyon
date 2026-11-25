// 「設定の固定」・3プリセット・移行判定の計算テスト (computeSmartSettings / applyPreset / decideOnboardingMode)。
// 期待:
//  - ポータル整理モード (smartModeEnabled) は廃止され残留キーが除去される
//  - 「設定の固定」は入力のロックだけ (値は変えない)
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(fileURLToPath(import.meta.url));

globalThis.UnipaExt = {};
new Function(readFileSync(path.join(root, "..", "src", "shared", "constants.js"), "utf8"))();
new Function(readFileSync(path.join(root, "..", "src", "shared", "storage.js"), "utf8"))();
new Function(readFileSync(path.join(root, "..", "src", "shared", "utils.js"), "utf8"))();

const { defaults, storageKeys } = globalThis.UnipaExt.constants;
const { computeSmartSettings, applyPreset, decideOnboardingMode } = globalThis.UnipaExt.utils;
const { lockedVisibleSettingKeys } = globalThis.UnipaExt.constants;

let failures = 0;
function check(name, actual, expected) {
  const ok = actual === expected;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : ` (actual=${String(actual)} / expected=${String(expected)})`}`);
}

const base = {
  lockOfficialSettings: false,
  portalConsolidationEnabled: false,
  dashboardEnabled: true,
  portalCleanupEnabled: false
};

// 1) ポータル整理モード (smartModeEnabled) は廃止済みで computeSmartSettings でも除去される
const cleaned = computeSmartSettings({
  stored: { ...base, smartModeEnabled: true, smartModePresetMigrated: true },
  defaults
});
check("廃止された smartModeEnabled は next に残らない", "smartModeEnabled" in cleaned.next, false);
check("廃止された smartModePresetMigrated は next に残らない", "smartModePresetMigrated" in cleaned.next, false);
check("ダッシュボード設定は勝手に書き換えられない", cleaned.next.dashboardEnabled, true);
check("サブポータル表示設定は勝手に書き換えられない", cleaned.next.portalCleanupEnabled, false);

// 2) 「設定の固定」ONのときだけ 公式の表示トグルの入力がロックされる (値は変えない)
const locked = computeSmartSettings({
  stored: { ...base, lockOfficialSettings: true, lockResetMigrated: true, showTopMenuCommon: false },
  defaults
});
check("設定の固定ONで 公式表示がロックされる", (locked.lockedKeys || []).includes("showTopMenuCommon"), true);
check("設定の固定ONで サブポータル表示もロックされる", (locked.lockedKeys || []).includes("portalCleanupEnabled"), true);
check("設定の固定ONで 値は変えない", locked.next.showTopMenuCommon, false);
check("設定の固定ONで ダッシュボードはロックされない", (locked.lockedKeys || []).includes("dashboardEnabled"), false);
check("設定の固定ONで 統合はロックされない", (locked.lockedKeys || []).includes("portalConsolidationEnabled"), false);
check("設定の固定OFFでは ロックされない", (computeSmartSettings({ stored: base, defaults }).lockedKeys || []).length, 0);
check("ロック対象は lockedVisibleSettingKeys だけ", (locked.lockedKeys || []).every((key) => lockedVisibleSettingKeys.includes(key)), true);

// 3) 旧仕様が書き込んだ「設定の固定=true」を一度だけ解除する (ロックが解除される)
const staleLock = computeSmartSettings({ stored: { ...base, lockOfficialSettings: true }, defaults });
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

// 4) 3プリセットの明示適用 (applyPreset)
const presetApplied = applyPreset({ customKeepFlag: "ignored", startupPreset20261023Migrated: true, smartModeEnabled: true, themeMode: "dark" }, "appearance");
check("appearance プリセットで dashboardEnabled が OFF になる", presetApplied.dashboardEnabled, false);
check("appearance プリセットで monospaceFontEnabled は既定 OFF", presetApplied.monospaceFontEnabled, false);
check("プリセット適用で旧強制移行フラグが除去される", "startupPreset20261023Migrated" in presetApplied, false);
check("プリセット適用で廃止済み smartModeEnabled が除去される", "smartModeEnabled" in presetApplied, false);
check("不正なプリセットIDは null を返す", applyPreset({}, "unknown-preset"), null);

const withOverrides = applyPreset({}, "standard", { themeMode: "dark", autoLoginClickEnabled: true });
check("プリセット適用時の上書きが反映される (themeMode)", withOverrides.themeMode, "dark");
check("プリセット適用時の上書きが反映される (autoLoginClickEnabled)", withOverrides.autoLoginClickEnabled, true);

// 5) 初回案内・既存ユーザー移行判定 (decideOnboardingMode)
check("全くの新規ユーザーは setup", decideOnboardingMode({ stored: null, onboardingCompleted: null, migrationState: null }).mode, "setup");
const legacyMigration = decideOnboardingMode({
  stored: { startupPreset20261023Migrated: true, dashboardEnabled: false },
  onboardingCompleted: "installed-before-1.5.0",
  migrationState: null
});
check("旧設定保有ユーザーは migrate", legacyMigration.mode, "migrate");
check("旧設定フラグありなら isLegacyPreset が true", legacyMigration.isLegacyPreset, true);
check("既存ユーザーだが未選択のみでも migrate", decideOnboardingMode({ stored: { dashboardEnabled: true }, onboardingCompleted: null, migrationState: null }).mode, "migrate");
check("移行カードで選択済み (migrated) なら none", decideOnboardingMode({
  stored: { dashboardEnabled: true },
  onboardingCompleted: null,
  migrationState: { status: "migrated", presetId: "standard" }
}).mode, "none");
check("移行カードで「今のまま続ける」(dismissed) なら none", decideOnboardingMode({
  stored: { dashboardEnabled: false },
  onboardingCompleted: null,
  migrationState: { status: "dismissed", keptExisting: true }
}).mode, "none");
check("初回セットアップ完了済み (オブジェクト形式) なら none", decideOnboardingMode({
  stored: { dashboardEnabled: true },
  onboardingCompleted: { presetId: "standard", completedAt: "2026-11-15T00:00:00.000Z" },
  migrationState: null
}).mode, "none");

// 6) storage.getSettings() が既存ユーザーの設定を黙って上書きしないこと
const memStorage = {
  [storageKeys.settings]: {
    monospaceFontEnabled: true,
    dashboardEnabled: false,
    lockResetMigrated: true,
    startupPreset20261023Migrated: true
  }
};
globalThis.chrome = {
  storage: {
    local: {
      get: async (keys) => {
        const keyList = Array.isArray(keys) ? keys : [keys];
        const out = {};
        keyList.forEach((k) => { if (k in memStorage) out[k] = memStorage[k]; });
        return out;
      },
      set: async (items) => { Object.assign(memStorage, items); },
      remove: async (keys) => { (Array.isArray(keys) ? keys : [keys]).forEach((k) => delete memStorage[k]); }
    }
  }
};
const loadedExisting = await globalThis.UnipaExt.storage.getSettings();
check("既存ユーザーの monospaceFontEnabled=true が黙って上書きされない", loadedExisting.monospaceFontEnabled, true);
check("既存ユーザーの dashboardEnabled=false が黙って上書きされない", loadedExisting.dashboardEnabled, false);
delete globalThis.chrome;

console.log(failures ? `${failures} failed` : "all passed");
process.exitCode = failures ? 1 : 0;
