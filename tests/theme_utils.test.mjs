// theme_utils.js (純関数) のオフラインテスト。node実行のみで動く。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(fileURLToPath(import.meta.url));

globalThis.UnipaExt = {};

const code = readFileSync(path.join(root, "..", "src", "shared", "theme_utils.js"), "utf8");
new Function(code)();

const { resolveThemeMode, applyThemeAttributes } = globalThis.UnipaExt.themeUtils;

let failures = 0;
function check(name, actual, expected) {
  const ok = actual === expected;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : ` (actual=${String(actual)} / expected=${String(expected)})`}`);
}

function fakeHtml() {
  return { dataset: {} };
}

// --- 配色モードの解決 ---
check("dark指定はdark", resolveThemeMode("dark", false), "dark");
check("light指定はlight", resolveThemeMode("light", true), "light");
check("system+OS darkはdark", resolveThemeMode("system", true), "dark");
check("system+OS lightはlight", resolveThemeMode("system", false), "light");
check("未収載値はsystem扱い+OS dark", resolveThemeMode("unknown", true), "dark");
check("null はsystem扱い", resolveThemeMode(null, true), "dark");

// --- 属性付与 ---
{
  const html = fakeHtml();
  applyThemeAttributes(html, {});
  check("既定=modern", html.dataset.unipaTheme, "modern");
  check("既定(system)+OS light=light", html.dataset.unipaThemeMode, "light");
}

{
  const html = fakeHtml();
  applyThemeAttributes(html, { themeMode: "dark" }, false);
  check("themeMode=darkはdark", html.dataset.unipaThemeMode, "dark");
}

{
  const html = fakeHtml();
  applyThemeAttributes(html, { themeMode: "system" }, true);
  check("themeMode=system+OS dark=dark", html.dataset.unipaThemeMode, "dark");
}

{
  const html = fakeHtml();
  // 旧バージョンの残留属性を掃除する
  html.dataset.unipaThemeMode = "dark";
  applyThemeAttributes(html, {});
  check("残留mode属性は上書きされる", html.dataset.unipaThemeMode, "light");
}

{
  const html = fakeHtml();
  applyThemeAttributes(html, { modernUiEnabled: false, themeMode: "dark" });
  check("modernUiEnabled=false はlegacy", html.dataset.unipaTheme, "legacy");
  check("legacy時はmode属性なし", "unipaThemeMode" in html.dataset, false);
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
