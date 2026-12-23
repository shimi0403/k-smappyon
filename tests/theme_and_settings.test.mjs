// constants.js 設定キーの増分テスト (既定値 / MD3テーマ / 廃止機能確認)。node実行のみで動く。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(fileURLToPath(import.meta.url));

globalThis.UnipaExt = {};

const code = readFileSync(path.join(root, "..", "src", "shared", "constants.js"), "utf8");
new Function(code)();

const { defaults, presets, presetCatalog, customThemePresets, storageKeys, lockedVisibleSettingKeys } = globalThis.UnipaExt.constants;

let failures = 0;
function check(name, actual, expected) {
  const ok = actual === expected;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : ` (actual=${String(actual)} / expected=${String(expected)})`}`);
}

// 標準の初期値: ダッシュボードON + 等幅フォントOFF(独立) + モダンUI廃止 + 下書き保存間隔300秒(5分)
check("modernUiEnabled は設定から廃止済み", "modernUiEnabled" in defaults, false);
check("monospaceFontEnabled 既定はfalse (独立設定)", defaults.monospaceFontEnabled, false);
check("dashboardEnabled 既定はtrue (標準プリセット)", defaults.dashboardEnabled, true);
check("autosaveInterval 既定は300秒(5分)", defaults.autosaveInterval, 300);
check("smartModeEnabled (ポータル整理モード) は設定から廃止済み", "smartModeEnabled" in defaults, false);
check("portalConsolidationEnabled 既定はfalse", defaults.portalConsolidationEnabled, false);
check("portalLessonBoxEnabled 既定はtrue", defaults.portalLessonBoxEnabled, true);
check("portalLessonColumns 既定は3", defaults.portalLessonColumns, 3);
check("portalLessonButtonIconsEnabled 既定はtrue", defaults.portalLessonButtonIconsEnabled, true);
check("portalLessonCardAssistEnabled 既定はtrue", defaults.portalLessonCardAssistEnabled, true);
check("classProfileRefineEnabled 既定はtrue", defaults.classProfileRefineEnabled, true);
check("autoLoginClickEnabled 既定はfalse", defaults.autoLoginClickEnabled, false);
check("autoReturnOnSessionTimeoutEnabled 既定はtrue", defaults.autoReturnOnSessionTimeoutEnabled, true);
check("closeStaleLoginTabsEnabled 既定はfalse", defaults.closeStaleLoginTabsEnabled, false);
check("classProfileAutoExpandEnabled 既定はtrue", defaults.classProfileAutoExpandEnabled, true);
check("classProfileSidebarFontSize 既定は14", defaults.classProfileSidebarFontSize, 14);
[
  "keepaliveEnabled", "submissionValidationEnabled", "dashboardShowLearning",
  "dashboardWidth", "dashboardPosition", "dashboardCollapsed", "dashboardShowMetrics",
  "dashboardShowNotices", "dashboardShowLinks", "dashboardShowRouteButtons",
  "wizardShowQuestionnaires", "wizardShowProfile", "wizardShowPortal",
  "uiScale", "showBanner", "showToast",
  "classProfileAutoExpandMon", "classProfileAutoExpandOthers",
  "classProfilePendingOnlyEnabled",
  "showAssignmentSearchPanel", "showMaterialsSearchPanel",
  "showProcessingText", "showLegacyDialogMarkers"
].forEach((removedKey) => {
  check(`${removedKey} は設定から廃止済み`, removedKey in defaults, false);
});
check("replaceHeaderLogoEnabled 既定はfalse", defaults.replaceHeaderLogoEnabled, false);
check("hideHeaderPersonalInfo 既定はfalse", defaults.hideHeaderPersonalInfo, false);
check("hideFooterEnabled 既定はfalse", defaults.hideFooterEnabled, false);
check("hideMonthScheduleTabEnabled 既定はfalse", defaults.hideMonthScheduleTabEnabled, false);
check("stopQuestionnaireTimer は設定から廃止済み", "stopQuestionnaireTimer" in defaults, false);
check("debugLoggingEnabled 既定はfalse", defaults.debugLoggingEnabled, false);
check("autoQuestionnaireRefreshMode 既定はoff", defaults.autoQuestionnaireRefreshMode, "off");

check("themeMode 既定はsystem", defaults.themeMode, "system");
check("themeMode の正規値集合", ["light", "dark", "system"].includes(defaults.themeMode), true);
check("lockedVisibleSettingKeys は新規キーを含まない (切替が効く)", lockedVisibleSettingKeys.includes("monospaceFontEnabled"), false);

// 3プリセット選択・初回ツアー機能は廃止済み
check("presets (3プリセット選択) は廃止済み", presets, undefined);
check("presetCatalog (3プリセット一覧) は廃止済み", presetCatalog, undefined);
check("storageKeys.onboardingCompleted は廃止済み", "onboardingCompleted" in storageKeys, false);
check("storageKeys.presetMigrationState は廃止済み", "presetMigrationState" in storageKeys, false);
check("storageKeys.onboardingTourState は廃止済み", "onboardingTourState" in storageKeys, false);

// popup.html の構造 (テンプレート・標準設定に戻す・モダンUIは廃止、等幅フォントが独立)
const popupHtml = readFileSync(path.join(root, "..", "src", "popup", "popup.html"), "utf8");
const popupJs = readFileSync(path.join(root, "..", "src", "popup", "popup.js"), "utf8");
check("popup.html に #quickPresetCard が存在しない (案A: 初回ガイド専用)", popupHtml.includes("quickPresetCard"), false);
check("popup.html に #resetDefaultSettingsButton が存在しない", popupHtml.includes("resetDefaultSettingsButton"), false);
check("popup.html に #modernUiEnabled が存在しない", popupHtml.includes("modernUiEnabled"), false);
check("popup.html に #monospaceFontEnabled が独立存在する", popupHtml.includes("monospaceFontEnabled"), true);
check("popup.html に #portalLessonButtonIconsEnabled が存在する", popupHtml.includes("portalLessonButtonIconsEnabled"), true);
check("popup.html に #portalLessonCardAssistEnabled が存在する", popupHtml.includes("portalLessonCardAssistEnabled"), true);
check("popup.html に #classProfileRefineEnabled が存在する", popupHtml.includes("classProfileRefineEnabled"), true);
check("popup.html に #classProfilePendingOnlyEnabled が存在しない", popupHtml.includes("classProfilePendingOnlyEnabled"), false);
check("popup.html に #smartModeEnabled (ポータル整理モード) が存在しない", popupHtml.includes("smartModeEnabled"), false);
check("popup.html に #hideMonthScheduleTabEnabled が存在する", popupHtml.includes("hideMonthScheduleTabEnabled"), true);
const directHideIds = [
  "hideMonthScheduleTabEnabled",
  "portalCleanupEnabled",
  "hideHeaderPersonalInfo",
  "hideFooterEnabled"
];
directHideIds.forEach((id) => {
  const hasInvert = new RegExp(`<input[^>]*\\sdata-invert="true"[^>]*\\sid="${id}"|<input[^>]*\\sid="${id}"[^>]*\\sdata-invert="true"`).test(popupHtml);
  check(`popup.html の #${id} は data-invert なし (ON=非表示)`, hasInvert, false);
});
const invertHideIds = lockedVisibleSettingKeys.filter((id) => !directHideIds.includes(id));
invertHideIds.forEach((id) => {
  const hasInvert = new RegExp(`<input[^>]*\\sdata-invert="true"[^>]*\\sid="${id}"|<input[^>]*\\sid="${id}"[^>]*\\sdata-invert="true"`).test(popupHtml);
  check(`popup.html のバニラ要素 #${id} は data-invert="true" (ON=非表示)`, hasInvert, true);
});
["showLessonBulletinTab", "showTestsTab", "showSubmittedTab", "showHiddenTab", "showPortalShortcutTabs"].forEach((id) => {
  const hasInvert = new RegExp(`<input[^>]*\\sdata-invert="true"[^>]*\\sid="${id}"|<input[^>]*\\sid="${id}"[^>]*\\sdata-invert="true"`).test(popupHtml);
  check(`popup.html の拡張追加タブ #${id} は data-invert なし (ON=表示)`, hasInvert, false);
});
check("popup.html の #hideHeaderPersonalInfo ラベルが「学籍番号・氏名を隠す」", popupHtml.includes("<strong>学籍番号・氏名を隠す</strong>"), true);
const appearanceSectionMatch = popupHtml.match(/<details[^>]*>\s*<summary>外観・配色<\/summary>([\s\S]*?)<\/details>/);
check("popup.html にセクション「外観・配色」が存在する", Boolean(appearanceSectionMatch), true);
if (appearanceSectionMatch) {
  ["themeMode", "courseColorCodingEnabled", "customThemeEnabled", "monospaceFontEnabled"].forEach((id) => {
    check(`「外観・配色」内に #${id} が含まれている`, appearanceSectionMatch[1].includes(`id="${id}"`), true);
  });
}
const bgSectionMatch = popupHtml.match(/<details[^>]*>\s*<summary>背景画像<\/summary>([\s\S]*?)<\/details>/);
check("popup.html に独立セクション「背景画像」が存在する", Boolean(bgSectionMatch), true);
if (bgSectionMatch) {
  ["customBgEnabled", "customBgAutoThemeEnabled", "customBgOverlayOpacity"].forEach((id) => {
    check(`「背景画像」内に #${id} が含まれている`, bgSectionMatch[1].includes(`id="${id}"`), true);
  });
}
check("topMenuRefineEnabled 既定はtrue", defaults.topMenuRefineEnabled, true);
check("customThemeEnabled 既定はfalse", defaults.customThemeEnabled, false);
check("customBgEnabled 既定はfalse", defaults.customBgEnabled, false);
check("customBgAutoThemeEnabled 既定はfalse", defaults.customBgAutoThemeEnabled, false);
check("customBgOverlayOpacity 既定は35", defaults.customBgOverlayOpacity, 35);
check("customBgBlur 既定は0", defaults.customBgBlur, 0);
check("customBgPanelOpacity 既定は88", defaults.customBgPanelOpacity, 88);
check("customThemePresets に5件ある", customThemePresets.length, 5);
check("storageKeys.customBgImage が定義されている", storageKeys.customBgImage, "unipa.custom.bg-image");
const storageJs = readFileSync(path.join(root, "..", "src", "shared", "storage.js"), "utf8");
const swJs = readFileSync(path.join(root, "..", "src", "background", "service_worker.js"), "utf8");
check("clearLocalData は背景画像キーを削除しない", !storageJs.includes("customBgImage"), true);
check("UPDATE_CACHE_KEYS は背景画像キーを削除しない", !swJs.includes("customBgImage"), true);
[
  "topMenuRefineEnabled",
  "autoReturnOnSessionTimeoutEnabled",
  "customThemeEnabled", "customThemeBg", "customThemeSurface", "customThemeText", "customThemeAccent",
  "customBgEnabled", "customBgAutoThemeEnabled", "customBgSelectButton", "customBgClearButton",
  "customBgOverlayOpacity", "customBgBlur", "customBgPanelOpacity"
].forEach((id) => {
  check(`popup.html に #${id} が存在する`, popupHtml.includes(`id="${id}"`), true);
});
const enumMatch = popupJs.match(/const ENUM_OPTIONS = Object\.freeze\(\{([\s\S]*?)\}\);/);
check("popup.js に ENUM_OPTIONS 定義がある", Boolean(enumMatch), true);
if (enumMatch) {
  for (const [, key, rawList] of enumMatch[1].matchAll(/(\w+):\s*\[([^\]]+)\]/g)) {
    const jsValues = [...rawList.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    const selectMatch = popupHtml.match(new RegExp(`<select[^>]*\\sid="${key}"[^>]*>([\\s\\S]*?)</select>`));
    const htmlValues = selectMatch ? [...selectMatch[1].matchAll(/<option[^>]*\svalue="([^"]+)"/g)].map((m) => m[1]) : [];
    check(`ENUM_OPTIONS.${key} が popup.html の選択肢と一致`, jsValues.join(","), htmlValues.join(","));
  }
}

console.log(failures ? `${failures} failed` : "all passed");
process.exitCode = failures ? 1 : 0;
