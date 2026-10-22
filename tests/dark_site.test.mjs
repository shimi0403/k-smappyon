// dark_site.css (公式ページの暗色シート) の回帰ガード。
// 詳細度ハック (:not(#unipa-dark-force)) と主要セレクタが消えていないことを保証する。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(fileURLToPath(import.meta.url));
const css = readFileSync(path.join(root, "..", "src", "content", "css", "dark_site.css"), "utf8");

let failures = 0;
function check(name, ok, detail = "") {
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : ` (${detail})`}`);
}

const SCOPE = 'html.unipa-ext-active[data-unipa-theme="modern"][data-unipa-theme-mode="dark"]:not([data-unipa-darkreader="true"])';

// 適用条件: モダン + dark + DR無効 (DR優先)
check("適用スコープが存在する", css.includes(SCOPE), "スコープが見つからない");
check("詳細度ハック (ID級1段) が入っている", css.includes(":not(#unipa-dark-force)"), "IDハックが無いと公式の#id指定に負ける");
check("DR有効時は自前ダークを出さない条件がある", css.includes(':not([data-unipa-darkreader="true"])'));

// 公式CSSの主要面を覆えていること
[
  [".portalSubDetail", "ポータルの左右パネル"],
  [".ourscheduleArea", "スケジュール面"],
  [".ui-tabs-nav > li", "タブ"],
  ["table th", "表の見出し"],
  [".ui-inputfield", "入力欄"],
  [".ui-dialog-content", "ダイアログ本文"],
  [".signPortal", "状態バッジ"],
  [".headerBtn", "ヘッダーの操作ボタン"],
  ["#login .loginForm", "ログイン画面"],
  [".textWeblearning", "クラスプロフィールのWeb Learning"],
  ["#portalCont h2 span", "茶アクセント (見出し)"],
  ["#login img", "ログイン画面の画像 (darkで沈むため隠す)"]
].forEach(([selector, label]) => {
  check(`${label} を覆っている (${selector})`, css.includes(selector), "セレクタが無い");
});

// 影を使わない (マット)
const shadows = [...css.matchAll(/box-shadow:\s*([^;]+);/g)].map((m) => m[1].trim()).filter((v) => v.replace(/!important$/, "").trim() !== "none");
check("影を使わない (マット)", shadows.length === 0, shadows.join(" / "));

// すべてのルールがスコープ + 詳細度ハック Firstly を持つこと (1つでも漏れると公式のID指定に負ける)
const ruleBlocks = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => !m[1].trim().startsWith("@"));
const unscoped = ruleBlocks.filter((m) => !m[1].includes('data-unipa-theme-mode="dark"'));
check("全ルールが dark スコープ付き", unscoped.length === 0, unscoped.map((m) => m[1].trim().slice(0, 60)).join(" | "));

const noHack = ruleBlocks.filter((m) => !m[1].includes(":not(#unipa-dark-force)"));
check("全ルールに詳細度ハックがある", noHack.length === 0, noHack.map((m) => m[1].trim().slice(0, 60)).join(" | "));

// カンマ区切りの各セレクタにスコープがあること (先頭だけ付くと他は効かない)
const partial = [];
for (const m of ruleBlocks) {
  const parts = m[1].split(",").map((s) => s.trim()).filter(Boolean);
  const scoped = parts.filter((p) => p.includes('data-unipa-theme-mode="dark"'));
  if (scoped.length !== parts.length) partial.push(parts[0].slice(0, 50));
}
check("カンマ区切りの各セレクタにスコープがある", partial.length === 0, partial.join(" | "));

console.log(failures ? `${failures} failed` : "all passed");
process.exitCode = failures ? 1 : 0;
