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
});
