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

const { cacheMatches, isSubmitted, isExpired, deduplicateAndSort, cleanExpiredCache, deduplicateQuestionnaires } = globalThis.UnipaExt.dataProcessor;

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
check("長題名でも【第N回】違いは別タスク (提出済み誤爆しない)", cacheMatches(
  { id: "a", title: "【第1回】リアクションペーパー", lessonName: "法学入門" },
  { id: "b", title: "【第2回】リアクションペーパー", lessonName: "法学入門" }
), false);
check("長題名でも丸括弧/丸数字違いは別タスク", cacheMatches(
  { id: "a", title: "リアクションペーパー（1）", lessonName: "法学入門" },
  { id: "b", title: "リアクションペーパー（2）", lessonName: "法学入門" }
) || cacheMatches(
  { id: "c", title: "コメントペーパー提出①", lessonName: "法学入門" },
  { id: "d", title: "コメントペーパー提出②", lessonName: "法学入門" }
), false);
check("ゼロ埋め同回は同一タスクとして吸収", cacheMatches(
  { id: "a", title: "【第01回】リアクションペーパー", lessonName: "法学入門" },
  { id: "b", title: "【第1回】リアクションペーパー", lessonName: "法学入門" }
), true);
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

// 科目特定前のアンケートが特定後と重複していたら必ず削除すること
const dedupedByCourse = deduplicateQuestionnaires([
  { id: "q-raw", title: "第1回講義アンケート", lessonName: "", category: "授業利用アンケート", date: "2099/11/23(月) 17:00", status: "unanswered" },
  { id: "q-scoped", title: "第1回講義アンケート", lessonName: "法学入門", category: "授業利用アンケート", date: "2099/11/23(月) 17:00", status: "unanswered" },
  { id: "q-other-course", title: "第1回講義アンケート", lessonName: "政治学概論", category: "授業利用アンケート", date: "2099/11/23(月) 17:00", status: "unanswered" },
  { id: "q-student", title: "学生意識調査", lessonName: "", category: "学生向けアンケート", studentTargeted: true, date: "2099/12/01", status: "unanswered" }
], {});
check("特定前アンケは特定後があると同タイトルでも削除される", dedupedByCourse.some((x) => x.id === "q-raw"), false);
check("特定後アンケと異科目同名アンケは両方維持される", dedupedByCourse.filter((x) => x.title === "第1回講義アンケート").length, 2);
check("学生向けアンケート(studentTargeted)は維持される", dedupedByCourse.some((x) => x.id === "q-student"), true);

// courseMap経由のみ科目特定済みになった場合も特定前を消すこと
const dedupedViaMap = deduplicateQuestionnaires([
  { id: "q-map-before", title: "反応調査", lessonName: "", date: "2099/11/10", status: "unanswered" },
  { id: "q-map-id", title: "反応調査", lessonName: "", date: "2099/11/10", status: "unanswered" }
], { "q-map-id": "民法入門" });
check("courseMapで特定された場合は未特定の片方を削除する", dedupedViaMap.length, 1);
check("courseMap側が残ること", dedupedViaMap[0]?.id, "q-map-id");

// 古い非表示項目の自動整理 (pruneStaleHiddenItems)
const { makeHiddenKey, pruneStaleHiddenItems } = globalThis.UnipaExt.dataProcessor;
const kLiveNotice = makeHiddenKey({ type: "掲示", title: "掲載中のお知らせ", from: "教務課" });
const kOldNotice = makeHiddenKey({ type: "掲示", title: "消えた古いお知らせ", from: "教務課" });
const kLiveTask = makeHiddenKey({ type: "課題", title: "提出中のレポート", lessonName: "法学入門" });
const kOldTask = makeHiddenKey({ type: "課題", title: "期限終了のレポート", lessonName: "法学入門" });
const kLiveEnq = makeHiddenKey({ type: "アンケート", title: "実施中アンケート", lessonName: "民法" });
const kOldEnq = makeHiddenKey({ type: "アンケート", title: "終了したアンケート", lessonName: "民法" });
const kOldTest = makeHiddenKey({ type: "テスト", title: "終了小テスト", lessonName: "経済学" });

const sampleHidden = {
  [kLiveNotice]: { key: kLiveNotice, type: "掲示", title: "掲載中のお知らせ", lessonName: "教務課" },
  [kOldNotice]: { key: kOldNotice, type: "掲示", title: "消えた古いお知らせ", lessonName: "教務課" },
  [kLiveTask]: { key: kLiveTask, type: "課題", title: "提出中のレポート", lessonName: "法学入門" },
  [kOldTask]: { key: kOldTask, type: "課題", title: "期限終了のレポート", lessonName: "法学入門" },
  [kLiveEnq]: { key: kLiveEnq, type: "アンケート", title: "実施中アンケート", lessonName: "民法" },
  [kOldEnq]: { key: kOldEnq, type: "アンケート", title: "終了したアンケート", lessonName: "民法" },
  [kOldTest]: { key: kOldTest, type: "テスト", title: "終了小テスト", lessonName: "経済学" }
};

// 未取得・未巡回の種別は誤消去せず保護する
const prunedUnfetched = pruneStaleHiddenItems(sampleHidden, {
  portalScanned: false,
  deadlinesScanned: false,
  questionnaireFetched: false,
  testFetched: false
});
check("未取得/未巡回時は非表示項目を1件も消さない", prunedUnfetched.removedCount, 0);
check("未取得/未巡回時は modified=false", prunedUnfetched.modified, false);

// 巡回済み・ポータル取得済みなら一覧から消えた項目だけ自動削除し、現役項目は残す
const prunedLive = pruneStaleHiddenItems(sampleHidden, {
  portalScanned: true,
  deadlinesScanned: true,
  portalRows: [{ type: "掲示", title: "掲載中のお知らせ", from: "教務課" }],
  deadlines: [{ type: "課題", title: "提出中のレポート", lessonName: "法学入門" }],
  questionnaires: [{ id: "q-live", type: "アンケート", title: "実施中アンケート", lessonName: "" }],
  tests: [],
  questionnaireFetched: true,
  testFetched: true,
  courseMap: { "q-live": "民法" }
});
check("一覧から消えた4件だけ削除される", prunedLive.removedCount, 4);
check("現役の掲示は残る", Boolean(prunedLive.hiddenItems[kLiveNotice]), true);
check("消えた古い掲示は自動削除される", Boolean(prunedLive.hiddenItems[kOldNotice]), false);
check("現役の課題は残る", Boolean(prunedLive.hiddenItems[kLiveTask]), true);
check("消えた古い課題は自動削除される", Boolean(prunedLive.hiddenItems[kOldTask]), false);
check("courseMap補完で現役と分かるアンケートは残る", Boolean(prunedLive.hiddenItems[kLiveEnq]), true);
check("消えた古いアンケートは自動削除される", Boolean(prunedLive.hiddenItems[kOldEnq]), false);
check("巡回済みで消えた古いテストは自動削除される", Boolean(prunedLive.hiddenItems[kOldTest]), false);

// 終日予定の非表示: 別日表示中は誤消去されず、同日表示中に消えた項目だけ整理される
const kAllDayToday = makeHiddenKey({ type: "終日予定", title: "第1回 導入講義", date: "2099/10/07(水)" });
const kAllDayOther = makeHiddenKey({ type: "終日予定", title: "別日の終日予定", date: "2099/10/08(木)" });
const kAllDayPast = makeHiddenKey({ type: "終日予定", title: "昔の終日予定", date: "2020/01/01(水)" });
const prunedAllDay = pruneStaleHiddenItems({
  [kAllDayToday]: { key: kAllDayToday, type: "終日予定", title: "第1回 導入講義", date: "2099/10/07(水)" },
  [kAllDayOther]: { key: kAllDayOther, type: "終日予定", title: "別日の終日予定", date: "2099/10/08(木)" },
  [kAllDayPast]: { key: kAllDayPast, type: "終日予定", title: "昔の終日予定", date: "2020/01/01(水)" }
}, {
  portalScanned: true,
  portalRows: [],
  allDayScanned: true,
  allDayDate: "2099/10/07(水)",
  allDayRows: [{ type: "終日予定", title: "第1回 導入講義", date: "2099/10/07(水)" }]
});
check("当日の現役終日予定は残る", Boolean(prunedAllDay.hiddenItems[kAllDayToday]), true);
check("別日(未来日)の終日予定は誤消去されない", Boolean(prunedAllDay.hiddenItems[kAllDayOther]), true);
check("過去日の古い終日予定は自動整理される", Boolean(prunedAllDay.hiddenItems[kAllDayPast]), false);

// 日表示の復活バグ防止: 15分グレース期間・授業カード掲示・もっと見る・空の終日領域
const FIXED_NOW = Date.parse("2026-10-09T12:00:00.000Z");
const kRecent = makeHiddenKey({ type: "掲示", title: "直前に非表示にした項目", lessonName: "メディア論" });
const kLessonOnly = makeHiddenKey({ type: "掲示", title: "授業カード内の連絡", lessonName: "メディア論" });
const kMoreNotice = makeHiddenKey({ type: "掲示", title: "2ページ目の古いお知らせ", from: "教務課" });
const kAllDayLoading = makeHiddenKey({ type: "終日予定", title: "休講日", date: "2026/10/09(金)" });

const prunedRecent = pruneStaleHiddenItems({
  [kRecent]: { key: kRecent, type: "掲示", title: "直前に非表示にした項目", lessonName: "メディア論", hiddenAt: new Date(FIXED_NOW - 60 * 1000).toISOString() }
}, {
  now: FIXED_NOW,
  portalScanned: true,
  portalRows: []
});
check("非表示から15分以内の項目は一覧欠落でも自動削除されない", Boolean(prunedRecent.hiddenItems[kRecent]), true);

const prunedAfterGrace = pruneStaleHiddenItems({
  [kRecent]: { key: kRecent, type: "掲示", title: "直前に非表示にした項目", lessonName: "メディア論", hiddenAt: new Date(FIXED_NOW - 20 * 60 * 1000).toISOString() }
}, {
  now: FIXED_NOW,
  portalScanned: true,
  portalRows: []
});
check("15分グレース期間経過後は一覧から消えていれば整理される", Boolean(prunedAfterGrace.hiddenItems[kRecent]), false);

const prunedLessonDayOnly = pruneStaleHiddenItems({
  [kLessonOnly]: { key: kLessonOnly, type: "掲示", title: "授業カード内の連絡", lessonName: "メディア論", source: "lesson-keiji" }
}, {
  now: FIXED_NOW,
  portalScanned: true,
  portalRows: [],
  lessonKeijiScanned: false,
  lessonKeijiRows: []
});
check("日表示のみ(lessonKeijiScanned=false)では授業カード掲示を誤消去しない", Boolean(prunedLessonDayOnly.hiddenItems[kLessonOnly]), true);

const prunedLessonFull = pruneStaleHiddenItems({
  [kLessonOnly]: { key: kLessonOnly, type: "掲示", title: "授業カード内の連絡", lessonName: "メディア論", source: "lesson-keiji" }
}, {
  now: FIXED_NOW,
  portalScanned: true,
  portalRows: [],
  lessonKeijiScanned: true,
  lessonKeijiRows: [{ type: "掲示", title: "授業カード内の連絡", lessonName: "メディア論", source: "lesson-keiji" }]
});
check("履修授業全走査時に現役の授業カード掲示は残る", Boolean(prunedLessonFull.hiddenItems[kLessonOnly]), true);

const prunedWithMore = pruneStaleHiddenItems({
  [kMoreNotice]: { key: kMoreNotice, type: "掲示", title: "2ページ目の古いお知らせ", lessonName: "教務課" }
}, {
  now: FIXED_NOW,
  portalScanned: true,
  portalHasMore: true,
  portalRows: [{ type: "掲示", title: "1ページ目のお知らせ", from: "教務課" }]
});
check("重要タブに「もっと見る」があるときは未展開の掲示を誤消去しない", Boolean(prunedWithMore.hiddenItems[kMoreNotice]), true);

const prunedEmptyAllDay = pruneStaleHiddenItems({
  [kAllDayLoading]: { key: kAllDayLoading, type: "終日予定", title: "休講日", date: "2026/10/09(金)", source: "allday" }
}, {
  now: FIXED_NOW,
  portalScanned: true,
  portalRows: [],
  allDayScanned: true,
  allDayDate: "2026/10/09(金)",
  allDayRows: []
});
check("allDayRowsが空(読込中/日付切替中)のときは終日予定を誤消去しない", Boolean(prunedEmptyAllDay.hiddenItems[kAllDayLoading]), true);

console.log(failures ? `${failures} failed` : "all passed");
process.exitCode = failures ? 1 : 0;
