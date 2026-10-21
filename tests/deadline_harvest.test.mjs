// deadline_harvest.js (純関数) のオフラインテスト。node実行のみで動く。
// 使い方: node tests\deadline_harvest.test.mjs
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(fileURLToPath(import.meta.url));

// manifest順で依存IIFEを実読込 (スタブなし)
const files = [
  path.join(root, "..", "src", "shared", "constants.js"),
  path.join(root, "..", "src", "content", "dashboard", "constants.js"),
  path.join(root, "..", "src", "content", "dashboard", "classification_utils.js"),
  path.join(root, "..", "src", "content", "dashboard", "deadline_harvest.js")
];
for (const file of files) {
  const code = readFileSync(file, "utf8");
  new Function(code)();
}

const { parseCandidate } = globalThis.UnipaExt.deadlineHarvest;

let failures = 0;
function check(name, actual, expected) {
  const ok = actual === expected;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : ` (actual=${JSON.stringify(String(actual))} / expected=${JSON.stringify(String(expected))})`}`);
}

// --- 基本系 ---
{
  const parsed = parseCandidate("提出期限：2026/11/02 23:59 第3回レポートを提出すること");
  check("課題keywordからtype=課題", parsed?.type, "課題");
  check("日付抽出 (年月日+時分)", parsed?.date, "2026/11/02 23:59");
  check("titleは日付/記号を除いた本文", parsed?.title, "第3回レポートを提出すること");
  check("hint無しはlesson=null", parsed?.lesson, null);
}
{
  const parsed = parseCandidate("アンケート「授業評価」 2026/10/30 まで");
  check("アンケートtype", parsed?.type, "アンケート");
  check("時分無しの日付", parsed?.date, "2026/10/30");
  check("アンケートtitle (type語も残す)", parsed?.title, "アンケート「授業評価」");
}
// --- 除外系 ---
check("テストkeywordは収集しない (type無し→null)", parseCandidate("第4回小テスト 2026/11/05 23:59"), null);
check("日付無しはnull", parseCandidate("レポートを忘れずに提出すること"), null);
check("keyword無しはnull", parseCandidate("2026/11/02 23:59 までに読んでおくこと"), null);
check("空文字はnull", parseCandidate("   "), null);
// --- 清掃系 ---
{
  const parsed = parseCandidate("【重要】火曜 文化人類学 課題① 提出期限 2026/12/24 23:59");
  check("【装飾】除去+title", parsed?.title, "火曜 文化人類学 課題①");
  check("年月日抽出", parsed?.date, "2026/12/24 23:59");
}
{
  const parsed = parseCandidate("コメントペーパーの提出 11/2 23:59");
  check("短年月日抽出", parsed?.date, "11/2 23:59");
}
// --- hint系 ---
{
  const parsed = parseCandidate("第3回レポート提出 2026/11/02", { lesson: " 木曜 芸術学B " });
  check("hint lesson採用 (trim)", parsed?.lesson, "木曜 芸術学B");
  check("hint lesson時もtitleは冷静", parsed?.title, "第3回レポート提出");
}
{
  const parsed = parseCandidate("レポート提出 2026/11/02", { title: "第3回レポート" });
  check("hint title採用", parsed?.title, "第3回レポート");
}

console.log(failures ? `${failures} failed` : "all passed");
process.exitCode = failures ? 1 : 0;
