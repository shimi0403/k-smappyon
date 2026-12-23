// deadline_harvest.dedupeSimilarEntries (純関数) テスト。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(fileURLToPath(import.meta.url));

globalThis.UnipaExt = {
  dateUtils: { extractDueDate: () => null, sortDeadlinesByDate: (items) => items }
};

const files = [
  path.join(root, "..", "src", "shared", "constants.js"),
  path.join(root, "..", "src", "content", "dashboard", "constants.js"),
  path.join(root, "..", "src", "content", "dashboard", "classification_utils.js"),
  path.join(root, "..", "src", "content", "dashboard", "data_processor.js"),
  path.join(root, "..", "src", "content", "dashboard", "deadline_harvest.js")
];
for (const file of files) {
  new Function(readFileSync(file, "utf8"))();
}

const { dedupeSimilarEntries } = globalThis.UnipaExt.deadlineHarvest;

let failures = 0;
function check(name, actual, expected) {
  const ok = actual === expected;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : ` (actual=${String(actual)} / expected=${String(expected)})`}`);
}

const badge = { id: "a", title: "第3回レポート", lessonName: "木曜 芸術学B" };
const row = { id: "b", title: "第3回レポートを提出すること", lessonName: "木曜 芸術学B" };
check("同科目内は題名包含で重複落とし", dedupeSimilarEntries([badge, row]).length, 1);
check("別科目は残す", dedupeSimilarEntries([
  { id: "a", title: "第3回レポート", lessonName: "木曜 芸術学B" },
  { id: "b", title: "第3回レポート", lessonName: "火曜 経済学入門" }
]).length, 2);
check("短い題名は包容でまとめない", dedupeSimilarEntries([
  { id: "a", title: "課題3", lessonName: "数学" },
  { id: "b", title: "課題3に関する報告", lessonName: "数学" }
]).length, 2);
check("全別題名はそのまま", dedupeSimilarEntries([badge, { id: "c", title: "コメントペーパー提出", lessonName: "木曜 芸術学B" }]).length, 2);
check("空配列", dedupeSimilarEntries([]).length, 0);
check("同一条は1本化", dedupeSimilarEntries([badge, { ...badge }]).length, 1);
check("【第N回】違いの別タスクは残す", dedupeSimilarEntries([
  { id: "a", title: "【第1回】レポート", lessonName: "火曜 経済学入門" },
  { id: "b", title: "【第2回】レポート", lessonName: "火曜 経済学入門" }
]).length, 2);
check("長題名でも【第N回】違いの別タスクは残す", dedupeSimilarEntries([
  { id: "a", title: "【第1回】リアクションペーパー", lessonName: "火曜 経済学入門" },
  { id: "b", title: "【第2回】リアクションペーパー", lessonName: "火曜 経済学入門" }
]).length, 2);

// 同題名・同科目でも期限が違えば別タスク (日付を無視して潰さない)
check("同題名でも期限違いは残す", dedupeSimilarEntries([
  { id: "a", title: "レポート", lessonName: "火曜 経済学入門", date: "2026/4/10 23:59" },
  { id: "b", title: "レポート", lessonName: "火曜 経済学入門", date: "2026/4/17 23:59" }
]).length, 2);
check("同題名・同日表記ゆれは1本化する", dedupeSimilarEntries([
  { id: "a", title: "レポート", lessonName: "火曜 経済学入門", date: "2026/4/10 23:59" },
  { id: "b", title: "レポート", lessonName: "火曜 経済学入門", date: "2026/4/10" }
]).length, 1);

console.log(failures ? `${failures} failed` : "all passed");
process.exitCode = failures ? 1 : 0;
