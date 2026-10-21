// theme_utils.js (純関数) のオフラインテスト。node実行のみで動く。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(fileURLToPath(import.meta.url));

globalThis.UnipaExt = {};

const code = readFileSync(path.join(root, "..", "src", "shared", "theme_utils.js"), "utf8");
new Function(code)();

const { applyThemeAttributes } = globalThis.UnipaExt.themeUtils;

let failures = 0;
function check(name, actual, expected) {
  const ok = actual === expected;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : ` (actual=${String(actual)} / expected=${String(expected)})`}`);
}

// ダーク配色は拡張を持たない (Dark Reader 等の外部ダーク拡張が担当するため)
check("resolveThemeMode は廃止", globalThis.UnipaExt.themeUtils.resolveThemeMode, undefined);

function fakeHtml() {
  return { dataset: {} };
}

{
  const html = fakeHtml();
  applyThemeAttributes(html, {});
  check("既定=modern", html.dataset.unipaTheme, "modern");
  check("mode属性は作らない", "unipaThemeMode" in html.dataset, false);
}

{
  const html = fakeHtml();
  // 旧バージョンの残留属性を掃除する
  html.dataset.unipaThemeMode = "dark";
  applyThemeAttributes(html, {});
  check("modern適用時も残留mode属性を掃除", "unipaThemeMode" in html.dataset, false);
}

{
  const html = fakeHtml();
  // 旧設定に themeMode 残留があっても無視する
  applyThemeAttributes(html, { modernUiEnabled: false, themeMode: "dark" });
  check("modernUiEnabled=false はlegacy", html.dataset.unipaTheme, "legacy");
  check("legacy時もmode属性なし", "unipaThemeMode" in html.dataset, false);
}

{
  const html = null;
  let threw = false;
  try {
    applyThemeAttributes(html, {});
  } catch (_error) {
    threw = true;
  }
  check("htmlElementなしは例外を出さない", threw, false);
}

console.log(failures ? `${failures} failed` : "all passed");
process.exitCode = failures ? 1 : 0;
