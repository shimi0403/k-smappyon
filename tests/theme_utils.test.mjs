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

check("dark指定は強制dark", resolveThemeMode("dark", false), "dark");
check("light指定は強制light", resolveThemeMode("light", true), "light");
check("system+OS darkはdark", resolveThemeMode("system", true), "dark");
check("system+OS lightはlight", resolveThemeMode("system", false), "light");
check("未収載値はsystem扱い+OS dark", resolveThemeMode("unknown", true), "dark");
check("null はsystem扱い+OS light", resolveThemeMode(null, false), "light");

function fakeHtml() {
  return { dataset: {} };
}

{
  const html = fakeHtml();
  applyThemeAttributes(html, {}, false);
  check("既定=modern", html.dataset.unipaTheme, "modern");
  check("既定=theme light(system+OS light)", html.dataset.unipaThemeMode, "light");
}

{
  const html = fakeHtml();
  applyThemeAttributes(html, { modernUiEnabled: false, themeMode: "dark" }, true);
  check("modernUiEnabled=false はlegacy", html.dataset.unipaTheme, "legacy");
  check("legacy時はmode属性を掃除", "unipaThemeMode" in html.dataset, false);
}

{
  const html = fakeHtml();
  applyThemeAttributes(html, { themeMode: "dark" }, false);
  check("themeMode=darkはdark attr", html.dataset.unipaThemeMode, "dark");
}

{
  const html = null;
  let threw = false;
  try {
    applyThemeAttributes(html, {}, false);
  } catch (_error) {
    threw = true;
  }
  check("htmlElementなしは例外を出さない", threw, false);
}

console.log(failures ? `${failures} failed` : "all passed");
process.exitCode = failures ? 1 : 0;
