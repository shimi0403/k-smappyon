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

const SCOPE = 'html.unipa-ext-active[data-unipa-theme-mode="dark"]:not([data-unipa-darkreader="true"])';
const SHARED_SCOPE = 'html.unipa-ext-active:is([data-unipa-theme-mode="dark"], [data-unipa-custom-theme="true"]):not([data-unipa-darkreader="true"])';

function splitTopLevelSelectors(selectorList) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < selectorList.length; i += 1) {
    const ch = selectorList[i];
    if (ch === "(") depth += 1;
    else if (ch === ")" && depth > 0) depth -= 1;
    else if (ch === "," && depth === 0) {
      const part = selectorList.slice(start, i).trim();
      if (part) parts.push(part);
      start = i + 1;
    }
  }
  const tail = selectorList.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

// 適用条件: モダン有無に関係なく dark + カスタムテーマ + DR無効 (DR優先)
check("暗専用スコープが存在する", css.includes(SCOPE), "暗専用スコープが見つからない");
check("ダーク・カスタム共通スコープが存在する", css.includes(SHARED_SCOPE), "カスタムテーマ共通スコープが見つからない");
check("リンク色がカスタムテーマ変数 (--unipa-link) に対応している", css.includes("var(--unipa-link, #7cc0ff)"), "--unipa-link が見つからない");
check("upLogo反転は暗専用スコープに限定されている", css.includes(`${SCOPE}:not(#unipa-dark-force) img[src*="upLogo" i]`), "upLogo反転が明カスタムにも漏れる");
check("モダンUIオフ(legacy)でもダークが効くよう modern 制限を持たない", !css.includes('[data-unipa-theme="modern"]'), "[data-unipa-theme=\"modern\"] が残っている");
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
  ["#login img", "ログイン画面の画像 (darkで沈むため隠す)"],
  ["footer", "フッター帯"],
  [".loginInfo", "ヘッダーのログイン情報"],
  [".infoBtn", "サブポータル情報ボタン (黒枠浮き防止)"],
  [".infoIcon", "サブポータル情報アイコン"]
].forEach(([selector, label]) => {
  check(`${label} を覆っている (${selector})`, css.includes(selector), "セレクタが無い");
});

check("情報アイコンに白ベタ反用の filter: invert を再混入しない", !/\.infoIcon\s*\{[^}]*filter:\s*invert/i.test(css), "SVG mask-image 方式を維持すること");
check("情報アイコンの SVG mask-image 統一ルールがある", css.includes("mask-image:") && css.includes("--unipa-on-primary-soft"));
check("未差し替え upLogo の黒帯透過ブレンドがある", css.includes("mix-blend-mode: screen"));

// 影を使わない (マット)
const shadows = [...css.matchAll(/box-shadow:\s*([^;]+);/g)].map((m) => m[1].trim()).filter((v) => v.replace(/!important$/, "").trim() !== "none");
check("影を使わない (マット)", shadows.length === 0, shadows.join(" / "));

// すべてのルールがスコープ + 詳細度ハック Firstly を持つこと (1つでも漏れると公式のID指定に負ける)
const ruleBlocks = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => !m[1].trim().startsWith("@"));
const unscoped = ruleBlocks.filter((m) => !m[1].includes('data-unipa-theme-mode="dark"'));
check("全ルールが dark スコープ付き", unscoped.length === 0, unscoped.map((m) => m[1].trim().slice(0, 60)).join(" | "));

const noHack = ruleBlocks.filter((m) => !m[1].includes(":not(#unipa-dark-force)"));
check("全ルールに詳細度ハックがある", noHack.length === 0, noHack.map((m) => m[1].trim().slice(0, 60)).join(" | "));

// カンマ区切りの各セレクタにスコープがあること (先頭だけ付くと他は効かない。:is(...) 内のカンマは分割しない)
const partial = [];
for (const m of ruleBlocks) {
  const parts = splitTopLevelSelectors(m[1]);
  const scoped = parts.filter((p) => p.includes('data-unipa-theme-mode="dark"'));
  if (scoped.length !== parts.length) partial.push(parts[0].slice(0, 50));
}
check("カンマ区切りの各セレクタにスコープがある", partial.length === 0, partial.join(" | "));

console.log(failures ? `${failures} failed` : "all passed");
process.exitCode = failures ? 1 : 0;
