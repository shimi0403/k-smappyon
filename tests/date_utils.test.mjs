import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));

globalThis.UnipaExt = {};
const code = fs.readFileSync(path.join(root, "..", "src", "content", "dashboard", "date_utils.js"), "utf8");
new Function(code)();
const { extractDueDate, formatRelative } = globalThis.UnipaExt.dateUtils;

function at(year, month, day, hour = 12, minute = 0) {
  return new Date(year, month - 1, day, hour, minute, 0, 0);
}

test("formatRelative: 当日中の期限は「本日」", (t) => {
  const now = at(2026, 11, 15, 6, 0);
  const due = at(2026, 11, 15, 23, 59);
  t.mock.timers.enable({ apis: ["Date"], now: now.getTime() });
  assert.equal(formatRelative(due), "本日");
});

test("formatRelative: 翌日の期限は「明日」", (t) => {
  const now = at(2026, 11, 15, 23, 58);
  const due = at(2026, 11, 16, 0, 5);
  t.mock.timers.enable({ apis: ["Date"], now: now.getTime() });
  assert.equal(formatRelative(due), "明日");
});

test("formatRelative: 2日以上先は暦日差で「残りN日」", (t) => {
  const now = at(2026, 11, 15, 23, 58);
  const due = at(2026, 11, 18, 0, 5);
  t.mock.timers.enable({ apis: ["Date"], now: now.getTime() });
  assert.equal(formatRelative(due), "残り3日");
});

test("formatRelative: 過ぎた期限は「期限切れ」", (t) => {
  const now = at(2026, 11, 15, 12, 0);
  const due = at(2026, 11, 14, 23, 59);
  t.mock.timers.enable({ apis: ["Date"], now: now.getTime() });
  assert.equal(formatRelative(due), "期限切れ");
});

test("extractDueDate: 時刻なしは当日23:59:59として扱う", () => {
  const due = extractDueDate("2026/11/15");
  assert.ok(due);
  assert.equal(due.getHours(), 23);
  assert.equal(due.getMinutes(), 59);
  assert.equal(due.getSeconds(), 59);
});

test("extractDueDate: 全角括弧の曜日付き締切日時から正確に時刻を抽出する", () => {
  const due = extractDueDate("2026/05/10（日） 17:00");
  assert.ok(due);
  assert.equal(due.getFullYear(), 2026);
  assert.equal(due.getMonth(), 4);
  assert.equal(due.getDate(), 10);
  assert.equal(due.getHours(), 17);
  assert.equal(due.getMinutes(), 0);
});
