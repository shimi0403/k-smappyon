// dark_reader_watcher.js (純関数部分) のオフラインテスト。node実行のみで動く。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(fileURLToPath(import.meta.url));

globalThis.UnipaExt = {};
globalThis.MutationObserver = class { observe() {} disconnect() {} };

const code = readFileSync(path.join(root, "..", "src", "content", "dark_reader_watcher.js"), "utf8");
new Function(code)();

const watcher = globalThis.UnipaExt.darkReaderWatcher;

let failures = 0;
function check(name, actual, expected) {
  const ok = actual === expected;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : ` (actual=${String(actual)} / expected=${String(expected)})`}`);
}

const fakeDoc = (present) => ({
  querySelector: (selector) => (present.includes(selector) ? {} : null)
});

// Dark Reader の存在検出: meta[name=darkreader] / style.darkreader / link.darkreader (staticモード)
check("meta[name=darkreader] を検出", watcher.detect(fakeDoc(["meta[name=darkreader]"])), true);
check("style.darkreader を検出", watcher.detect(fakeDoc(["style.darkreader"])), true);
check("link.darkreader を検出 (staticモード)", watcher.detect(fakeDoc(["link.darkreader"])), true);
check("どちらも無ければfalse", watcher.detect(fakeDoc([])), false);
check("querySelector無しのdocでも例外を出さない", watcher.detect({}), false);

// 属性の反映/解除
{
  const html = { dataset: {} };
  check("検出時はdata-unipa-darkreader=true", watcher.syncAttr(html, fakeDoc(["style.darkreader"])), true);
  check("属性が立つ", html.dataset.unipaDarkreader, "true");
  check("非検出時はfalseを返す", watcher.syncAttr(html, fakeDoc([])), false);
  check("属性が消える", "unipaDarkreader" in html.dataset, false);
}

console.log(failures ? `${failures} failed` : "all passed");
process.exitCode = failures ? 1 : 0;
