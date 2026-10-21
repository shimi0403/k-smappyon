// data_processor.js (純関数) のオフラインテスト。node実行のみで動く。
// 使い方: node tests\data_processor.test.mjs
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(fileURLToPath(import.meta.url));

// 依存の最小スタブ (date_utils.js / scanner.js は読まない)
globalThis.UnipaExt = {
  dateUtils: {
    extractDueDate: (value) => {
      const match = String(value || "").match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
      return match ? new Date(+match[1], +match[2] - 1, +match[3]) : null;
    },
    sortDeadlinesByDate: (items) => items
  },
  scanner: {
    makeId: (type, title, lesson, date) => [type, title, lesson, date].join("|")
  }
};

const code = readFileSync(path.join(root, "..", "src", "content", "dashboard", "data_processor.js"), "utf8");
new Function(code)();

const { cacheMatches, isSubmitted, isExpired, deduplicateAndSort, cleanExpiredCache } = globalThis.UnipaExt.dataProcessor;

let failures = 0;
function check(name, actual, expected) {
  const ok = actual === expected;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : ` (actual=${String(actual)} / expected=${String(expected)})`}`);
}

check("同IDで一致", cacheMatches({ id: "x1", title: "A", lessonName: "数学" }, { id: "x1", title: "B", lessonName: "英語" }), true);
check("ID違い・同題名同科目で一致", cacheMatches(
  { id: "a", title: "第4回 コメントペーパーの提出", lessonName: "木曜 芸術学B" },
  { id: "b", title: "第4回 コメントペーパーの提出", lessonName: "木曜 芸術学B" }
), true);
check("題名装飾【】を吸収して一致", cacheMatches(
  { id: "a", title: "【重要】提出課題のお知らせ", lessonName: "数学" },
  { id: "b", title: "提出課題のお知らせ", lessonName: " 数学 " }
), true);
check("装飾込みの短題名は別回と一致しない", cacheMatches(
  { id: "a", title: "【第1回】レポート", lessonName: "火曜 経済学入門" },
  { id: "b", title: "【第2回】レポート", lessonName: "火曜 経済学入門" }
), false);
check("丸括弧番号違いは別タスク", cacheMatches(
  { id: "a", title: "レポート（1）", lessonName: "水曜 数学" },
  { id: "b", title: "レポート（2）", lessonName: "水曜 数学" }
), false);
check("空白差のみの短題名は同一タスク", cacheMatches(
  { id: "a", title: "レポート", lessonName: "数学" },
  { id: "b", title: "レポート ", lessonName: "数学" }
), true);
check("科目包含で一致", cacheMatches(
  { title: "レポート提出", lessonName: "火曜 経済学入門" },
  { title: "レポート提出", lessonName: "経済学入門" }
), true);
check("科目無関係なら不一致", cacheMatches(
  { title: "レポート提出", lessonName: "経済学入門" },
  { title: "レポート提出", lessonName: "英文学概論" }
), false);
check("短い題名は部分一致しない", cacheMatches(
  { title: "課題3", lessonName: "数学" },
  { title: "課題3に関する報告", lessonName: "数学" }
), false);
check("題名が全く別なら不一致", cacheMatches(
  { title: "小テスト第1回", lessonName: "数学" },
  { title: "レポート提出", lessonName: "数学" }
), false);
check("lessonName空は許容で一致", cacheMatches(
  { title: "履修登録の確認", lessonName: "" },
  { title: "履修登録の確認", lessonName: "数学" }
), true);
check("isSubmittedでcache内ヒット", isSubmitted(
  { id: "a", title: "第4回 コメントペーパーの提出", lessonName: "芸術学B" },
  { k1: { id: "z", title: "第4回 コメントペーパーの提出", lessonName: "芸術学B" } }
), true);
check("期限切れ判定はdateソース", isExpired(
  { date: "2020-01-01" },
  Date.parse("2021-01-01T00:00:00Z")
), true);
const NOW_MS = Date.now();
// ローカル0時を跨ぐと+1日が「今日」になり過去扱いで落ちるため+2日を使う。
const future = (days) => new Date(NOW_MS + days * 86400000).toISOString().slice(0, 10);
const merged = deduplicateAndSort(
  [
    { id: "d1", title: "旧", date: future(2) },
    { id: "d1", title: "新", date: future(2) },
    { id: "d2", title: "別", date: future(3) }
  ],
  {}
);
check("重複はID基準で1件化", merged.filter((item) => item.id === "d1").length, 1);
check("重複統合は後出しで上書き", merged.find((item) => item.id === "d1")?.title, "新");

const cleaned = cleanExpiredCache({
  keep: { title: "残す課題", date: future(30) },
  drop: { title: "消す課題", date: "2020-01-01" }
}, 7);
check("提出済みcacheの期限切れ掃除", Boolean(cleaned.submittedCache?.keep) && !cleaned.submittedCache.drop, true);

console.log(failures ? `${failures} failed` : "all passed");
process.exitCode = failures ? 1 : 0;
