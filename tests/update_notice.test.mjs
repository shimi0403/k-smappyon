// update_notice.js の状態判定 (純関数) テスト。node実行のみで動く。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(fileURLToPath(import.meta.url));

globalThis.UnipaExt = {};

const code = readFileSync(path.join(root, "..", "src", "content", "update_notice.js"), "utf8");
new Function(code)();

const { decideNotice } = globalThis.UnipaExt.updateNotice;

let failures = 0;
function check(name, actual, expected) {
  const ok = actual === expected;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : ` (actual=${String(actual)} / expected=${String(expected)})`}`);
}

check("初回 (record無し) は基準作成のみ・非表示", decideNotice(null, "2.2").show, false);
check("初回はbaselineを立てる", decideNotice(null, "2.2").baseline, true);
check("同バージョンは非表示", decideNotice({ version: "2.2" }, "2.2").show, false);
check("異バージョンは表示", decideNotice({ version: "2.2" }, "2.3").show, true);
check("破損recordは基準として作り直す", decideNotice({}, "2.3").show, false);
check("破損recordもbaseline=true", decideNotice({}, "2.3").baseline, true);
check("現行version空なら非表示 (安全側)", decideNotice({ version: "2.2" }, "").show, false);

console.log(failures ? `${failures} failed` : "all passed");
process.exitCode = failures ? 1 : 0;
