import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const readSrc = (...parts) => fs.readFileSync(path.join(root, "..", ...parts), "utf8");

test("date_utils: 不正日付・分数・ハイフン回次を未来期限として誤抽出しない", () => {
  globalThis.UnipaExt = {};
  new Function(readSrc("src", "content", "dashboard", "date_utils.js"))();
  const { extractDueDate } = globalThis.UnipaExt.dateUtils;

  assert.equal(extractDueDate("2026/02/30 12:00"), null, "存在しない2月30日をロールオーバーさせない");
  assert.equal(extractDueDate("得点 15/30 点"), null, "15/30の分数を日付誤認しない");
  assert.equal(extractDueDate("第1-2回 リアクションペーパー"), null, "ハイフン回次を日付誤認しない");
  const valid = extractDueDate("2026/11/24(火) 23:59");
  assert.ok(valid && valid.getFullYear() === 2026 && valid.getMonth() === 10 && valid.getDate() === 24);
});

test("data_processor: ハイフン区切りの回次違い課題(10-1 vs 10-2)を別タスクとして区別する", () => {
  globalThis.UnipaExt = {};
  new Function(readSrc("src", "shared", "utils.js"))();
  new Function(readSrc("src", "content", "dashboard", "date_utils.js"))();
  new Function(readSrc("src", "content", "dashboard", "data_processor.js"))();
  const { cacheMatches } = globalThis.UnipaExt.dataProcessor;

  const item10_2 = { id: "k2", title: "【10-2】リアクションペーパー課題", lessonName: "日本史概論" };
  const cache10_1 = { id: "k1", title: "【10-1】リアクションペーパー課題", lessonName: "日本史概論" };
  assert.equal(cacheMatches(item10_2, cache10_1), false, "10-1提出で10-2を提出済み扱いしない");
});

test("utils: getJstParts はタイムゾーン非依存のUTC+9で算出し、postPartialForm はViewStateを書き戻す", async () => {
  globalThis.UnipaExt = {};
  new Function(readSrc("src", "shared", "utils.js"))();
  const { getJstParts, isJstMaintenanceWindow, postPartialForm } = globalThis.UnipaExt.utils;

  // 2026-07-01T17:30:00Z = JST 02:30 (メンテ帯)
  const utc = new Date("2026-07-01T17:30:00Z");
  assert.deepEqual(getJstParts(utc), { hour: 2, minute: 30 });
  assert.equal(isJstMaintenanceWindow(utc), true);

  // postPartialForm: ViewState書き戻し + 本文エコー内の「エラー」「失敗」で偽陽性にならないこと
  const vsInput = { value: "OLD_VS" };
  const fakeForm = {
    id: "funcForm",
    action: "https://ksmapy.kokugakuin.ac.jp/uprx/test",
    querySelectorAll: (sel) => (sel.includes("ViewState") ? [vsInput] : [])
  };
  const fakeButton = { id: "funcForm:tempSave", closest: () => fakeForm };
  const origFormData = globalThis.FormData;
  const origFetch = globalThis.fetch;
  try {
    globalThis.FormData = class {
      constructor() { this.map = new Map(); }
      set(k, v) { this.map.set(k, v); }
      has(k) { return this.map.has(k); }
    };
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      text: async () => `<?xml version="1.0"?><partial-response><changes><update id="funcForm:ans"><![CDATA[エラー処理と失敗例の考察]]></update><update id="javax.faces.ViewState"><![CDATA[NEW_VS_999]]></update></changes></partial-response>`
    });
    const res = await postPartialForm(fakeButton);
    assert.equal(res.ok, true, "本文エコー内の語句で失敗誤判定しないこと");
    assert.equal(vsInput.value, "NEW_VS_999", "新しいViewStateがフォームへ書き戻されること");
  } finally {
    globalThis.FormData = origFormData;
    globalThis.fetch = origFetch;
  }
});

test("監査回帰ガード: 未定義関数呼び出し・style_sanitizer・旧リリース文言・welcomeカスタムテーマ適用漏れがないこと", () => {
  const enhancer = readSrc("src", "content", "page_enhancer.js");
  assert.equal(enhancer.includes("clearClassProfilePendingFilter"), false, "未定義関数 clearClassProfilePendingFilter が残っていないこと");
  assert.equal(enhancer.includes('!submit.closest?.("[data-unipa-extension=\'true\']")'), false, "連打防止ガードが値固定になっていないこと");

  const manifest = readSrc("manifest.json");
  assert.equal(manifest.includes("style_sanitizer.js"), false, "廃止モジュール style_sanitizer.js が manifest に残っていないこと");
  assert.equal(fs.existsSync(path.join(root, "..", "src", "content", "style_sanitizer.js")), false);
  assert.equal(manifest.includes("onboarding_guide.js"), false, "廃止モジュール onboarding_guide.js が manifest に残っていないこと");
  assert.equal(fs.existsSync(path.join(root, "..", "src", "content", "onboarding_guide.js")), false);

  const welcomeJs = readSrc("src", "welcome", "welcome.js");
  const welcomeHtml = readSrc("src", "welcome", "welcome.html");
  const updateNoticeJs = readSrc("src", "content", "update_notice.js");
  assert.equal(welcomeHtml.includes("setupContent"), false, "廃止された初回セットアップUI (#setupContent) が welcome.html に残っていないこと");
  assert.equal(welcomeHtml.includes("presetCardList"), false, "廃止された3プリセット選択 (#presetCardList) が welcome.html に残っていないこと");
  assert.equal(welcomeHtml.includes("setupOpenPortalTourButton"), false, "廃止されたツアー起動ボタンが welcome.html に残っていないこと");
  assert.ok(welcomeJs.includes("applyThemeAttributes(document.body, next || {}, prefersDark, { popup: true })"), "welcome.js が { popup: true } 付きでカスタムテーマを適用すること");
  for (const [name, txt] of [["welcome.html", welcomeHtml], ["welcome.js", welcomeJs], ["update_notice.js", updateNoticeJs]]) {
    assert.equal(/プリセット切替|標準設定に戻す|標準設定リセット/.test(txt), false, `${name} に廃止機能の文言が残っていないこと`);
  }

  const swJs = readSrc("src", "background", "service_worker.js");
  assert.ok(swJs.includes("settings?.extensionEnabled === false || settings?.closeStaleLoginTabsEnabled !== true"), "closeStaleLoginTabs が extensionEnabled=false 時に発火しないこと");
  assert.equal(welcomeHtml.includes("<li>"), false, "welcome.html に welcome.js と重複する静的 <li> が残っていないこと");
  assert.equal(readSrc("src", "content", "css", "theme.css").includes(".unipa-metric"), false, "未使用の .unipa-metric が残っていないこと");
  assert.equal(readSrc("src", "content", "css", "app.css").includes("#unipa-syllabus-refine-count"), false, "未使用の #unipa-syllabus-refine-count が残っていないこと");
});

test("アンケート回帰: 本番兄弟.ui-panel構造から区分・学生向けを抽出し、別期限の過去回答済みで今週の未回答を消さない", () => {
  globalThis.UnipaExt = {};
  new Function(readSrc("src", "shared", "constants.js"))();
  new Function(readSrc("src", "shared", "utils.js"))();
  new Function(readSrc("src", "shared", "storage.js"))();
  new Function(readSrc("src", "content", "dashboard", "date_utils.js"))();
  new Function(readSrc("src", "content", "dashboard", "data_processor.js"))();
  const { cacheMatches, isCompletedItem } = globalThis.UnipaExt.dataProcessor;
  const { isElementHidden, hasConflictErrorInDocument } = globalThis.UnipaExt.utils;

  // 先週(10/07)回答済みと同タイトルでも今週(10/14)未回答を完了誤判定しない
  const thisWeek = {
    id: "questionnaire:week2",
    type: "アンケート",
    title: "講義内で課題を確認してください。",
    lessonName: "",
    date: "2026/10/14(水) 11:00（あと5日）",
    status: "unanswered"
  };
  const lastWeekAnswered = {
    id: "questionnaire:week1",
    type: "アンケート",
    title: "講義内で課題を確認してください。",
    lessonName: "国際政治B",
    date: "2026/10/07(水) 11:00",
    status: "answered"
  };
  assert.equal(cacheMatches(thisWeek, lastWeekAnswered), false, "別期限の過去回答済みキャッシュと誤一致しないこと");
  assert.equal(
    isCompletedItem(thisWeek, { [lastWeekAnswered.id]: lastWeekAnswered }, [thisWeek, lastWeekAnswered]),
    false,
    "過去回の回答済みアンケートで今週の未回答を完了誤判定しないこと"
  );

  // 同一期限の回答済みとは一致する
  const sameWeekAnswered = { ...lastWeekAnswered, id: "questionnaire:same", date: "2026/10/14(水) 11:00" };
  assert.equal(cacheMatches(thisWeek, sameWeekAnswered), true, "同一期限なら一致すること");

  // 共通ヘルパー (isElementHidden / hasConflictErrorInDocument)
  assert.equal(isElementHidden({ hidden: false, getAttribute: (k) => (k === "aria-hidden" ? "true" : "") }), true);
  assert.equal(isElementHidden({ hidden: false, style: { display: "none" } }), true);
  assert.equal(hasConflictErrorInDocument({
    title: "Error Page",
    getElementById: (id) => (id === "errForm" ? { innerText: "別の画面で操作されたため処理を継続できません。" } : null),
    body: { innerText: "" }
  }), true);
  assert.equal(hasConflictErrorInDocument({
    title: "K-SMAPYⅡ",
    getElementById: (id) => (id === "portalSupport" ? {} : null),
    body: { innerText: "別の画面で操作に関するお知らせ" }
  }), false);

  // scanner.scanQuestionnaireListPage: 本番と同じ「兄弟 .ui-panel + table.enqHeaderGrid」構造
  const makePanel = (titleText) => ({
    classList: { contains: (c) => c === "ui-panel" },
    querySelector: (sel) => (sel.includes(".ui-panel-title") ? { textContent: titleText } : null),
    previousElementSibling: null
  });
  const classPanel = makePanel("授業利用");
  const script1 = { tagName: "SCRIPT", classList: { contains: () => false }, querySelector: () => null, previousElementSibling: classPanel };
  const grid1 = {
    closest: () => null,
    previousElementSibling: script1,
    querySelector: (sel) => {
      if (sel.includes(".enqName")) return { textContent: "第2回リアクションペーパー" };
      if (sel.includes(".kigen")) return { textContent: "期限：2026/10/14(水) 11:00" };
      if (sel.includes(".sign")) return { textContent: "未回答", classList: { contains: (c) => c === "signStillAns" } };
      return null;
    }
  };
  const studentPanel = makePanel("学生向けアンケート");
  studentPanel.previousElementSibling = grid1;
  const grid2 = {
    closest: () => null,
    previousElementSibling: studentPanel,
    querySelector: (sel) => {
      if (sel.includes(".enqName")) return { textContent: "学内アンケート" };
      if (sel.includes(".kigen")) return { textContent: "期限：2035/12/31(月) 23:59" };
      if (sel.includes(".sign")) return { textContent: "回答中", classList: { contains: (c) => c === "signInAns" } };
      return null;
    }
  };
  const prevDoc = globalThis.document;
  try {
    globalThis.document = {
      documentElement: { dataset: { unipaPage: "questionnaires" } },
      querySelectorAll: (sel) => (sel.includes("enqHeaderGrid") ? [grid1, grid2] : []),
      querySelector: () => null
    };
    new Function(readSrc("src", "content", "dashboard", "scanner.js"))();
    const scanned = globalThis.UnipaExt.scanner.scanQuestionnaireListPage();
    assert.equal(scanned.length, 2);
    assert.equal(scanned[0].category, "授業利用");
    assert.equal(scanned[0].studentTargeted, false);
    assert.equal(scanned[1].category, "学生向けアンケート");
    assert.equal(scanned[1].studentTargeted, true);
  } finally {
    globalThis.document = prevDoc;
  }
});
