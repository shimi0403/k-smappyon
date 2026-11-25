# Dark Reader前提 + 等幅モダンUI 実装計画

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 自前ダークモードを削除し、Dark Reader (外部ダーク拡張) と共存する MD3風モダンUIに改修する。本体部品にもMD3の「形」と等幅フォントを適用する。

**Architecture:** 色 (surface/text) は拡張が `!important` で持たず `:where()` 等詳細度で宣言 → Dark Readerの動的CSSが上書き可能。形 (radius・カラーバンド・no-shadow) は `!important` で app.css のフラット固定に勝ち続ける。`themeMode` (light/dark/system) 全廃、DRなし=ライト固定。

**Tech:** Vanilla JS (MV3 content script) / CSS / node:test + Playwright e2e

**Spec:** 本チャット確定事項 (docs/plans/dark-reader-mono-20261022.md の Design lock に転載)

## Design lock (確定事項)

1. 削除: `themeMode` 設定・prefers-dark リスナー・`data-unipa-theme-mode` 属性・theme.css/popup.css の自前 dark トークン
2. 維持: `modernUiEnabled` (modern/legacy 切替)・MD3青 (primary #29537e 系)・トーン別左カラーバンド (機能要素)
3. 色: 自前部品の色宣言は非 `!important`。DR は後から注入されるので後勝ち引分け以上で上書き可
4. 形: `border-radius`/`border-left` (トーン帯) は `!important` 維持
5. マット: 影・グラデ・発光・blur は 全面禁止 (公式部品の公式影も消す)
6. フォント (modern スコープのみ): `--unipa-font: ui-monospace, "Cascadia Mono", Consolas, "MS Gothic", "Noto Sans Mono", monospace`
   - `letter-spacing` は一切変更しない (前回メイリオ事故の再発防止)
   - 拡張部品は `line-height: 1.6`、数値は `font-variant-numeric: tabular-nums`
   - 公式ページは本体 font サイズ不変、font-family のみ差し替え
7. 本体部品のMD3化 (色は触らない・形のみ): `.ui-button`→pill, `.ui-tabs`→角丸, `.ui-inputfield`→角丸, `.ui-dialog`→角丸 20px
8. 保存済み `themeMode` キーは無視 (削除も正規化もしない)

## Global Constraints

- マット厳守: `box-shadow: none`, `backdrop-filter: none` (新規の影・発光禁止)
- modern スコープ: ページ=`html.unipa-ext-active[data-unipa-theme="modern"]`, popup=`body[data-unipa-theme="modern"]`
- フォントスタックは上記 Design lock #6 を verbatim で使う
- app.css は旧見た目を `!important` 固定している → 形の上書きは常に `!important`
- 既存テスト構成: `npm test` (unit, node:test), `npm run test:e2e`

## Review Focus

1. 旧設定に `themeMode: "dark"` が残留している環境 → 属性を作らずライトで描くこと。→ Task 1 unit「残留themeModeでmode属性を作らない」
2. DR が無い環境 → 自前ライト配色が完全に適用される (中途半端な暗色が残らない)。→ Task 3 e2e 既定色アサート
3. DR 類似の外部CSS → 自部品の色が上書きされ、形 (radius) は残る。→ Task 3 e2e 上書き可否テスト
4. 公式 `.ui-*` 部品 (menu・dropdown・dialog) → layout/z-index/display を壊さない (radius/shadow のみ)。→ Task 4 実サイトスクショ確認
5. popup へのバックアップimport (`themeMode:"dark"` 入り) → 同 #1 と同じ。→ Task 1 unit で共通担保

---

### Task 1: theme_utils から mode 解決を除去

**Files:**
- Modify: `src/shared/theme_utils.js`
- Modify: `src/content/main.js` (applyTheme / bindPrefersDarkListener 消去, 31-43行目付近)
- Modify: `src/popup/popup.js` (applyPopupTheme の prefersDark 消去, 45-50行目)
- Test: `tests/theme_utils.test.mjs` (全面書き換え)

**Interfaces:**
- Produces: `applyThemeAttributes(htmlElement, settings)` (旧 3引数呼出しを全廃)。`resolveThemeMode` はexportから削除。`unipaThemeMode` 属性は常に dataset から削除。
- Consumes: なし

- [ ] **Step 1: tests/theme_utils.test.mjs を新 spec で書く (先にRED)**

アサート:
- `applyThemeAttributes(html, {})` → `unipaTheme="modern"`、`"unipaThemeMode" in html.dataset === false`
- 前もって `html.dataset.unipaThemeMode = "dark"` を仕込んでからmodern適用 → false (modernでも掃除)
- `{ modernUiEnabled: false, themeMode: "dark" }` → `unipaTheme="legacy"` かつ mode属性なし
- `globalThis.UnipaExt.themeUtils.resolveThemeMode === undefined`
- 例外なし (htmlElement=null でも)

- [ ] **Step 2: RED確認** `node --test tests/theme_utils.test.mjs` → FAIL
- [ ] **Step 3: theme_utils.js を書換** — resolveThemeMode 削除 / applyThemeAttributes は2引数で `dataset.unipaTheme = modern|legacy` を付与し、単一 cleanup `delete htmlElement.dataset.unipaThemeMode`。
- [ ] **Step 4:** `node --test tests/theme_utils.test.mjs` → PASS
- [ ] **Step 5:** main.js: `applyTheme` を `(settings)` 1引数化 (prefersDark 削除)、`bindPrefersDarkListener` 関数・呼出・cleanup (prefersDarkMedia) 全削除。popup.js: `applyPopupTheme` の `prefersDark` を削り `themeUtils.applyThemeAttributes(document.body, settings)` 1引数化。
- [ ] **Step 6:** `npm test` 全部 PASS (theme_and_settings.test.mjs は Task 2 で対応するので themeMode分の FAIL 記載を Task 2 で直す。ここでは FAILしてよいのは theme_and_settings.test.mjs の themeMode 2件のみ)
- [ ] **Step 7: Commit** `git add -A && git commit -m "refactor(theme): remove themeMode resolution, Dark Reader will own dark colors"`

### Task 2: settings/popup から themeMode を削除

**Files:**
- Modify: `src/shared/constants.js` (defaults から `themeMode: "system"` 削除, 120行目)
- Modify: `src/popup/popup.html` (外観の themeMode select 削除, 79行目; modernUiEnabled の説明文更新)
- Modify: `src/popup/popup.css` (dark var ブロック削除 432-446行目; modern block に font 追加)
- Test: `tests/theme_and_settings.test.mjs` (themeMode 2 チェックを「defaults に themeMode 無し」へ)

- [ ] **Step 1: unit RED** — theme_and_settings.test.mjs の既存 themeMode 2チェックを削除し `check("defaults に themeMode 無し (Dark Reader前提のため)", "themeMode" in defaults, false);` を追加
- [ ] **Step 2:** `node --test tests/theme_and_settings.test.mjs` → FAIL
- [ ] **Step 3:** constants.js から themeMode 削除 / popup.html の select 削除 (label 丸ごと) / 説明文: `<small>角丸と等幅フォントのMD3風モダンUI。ダーク配色はDark Reader等のダーク拡張に任せます</small>`
- [ ] **Step 4:** tests 回収 → PASS (`npm test`)
- [ ] **Step 5:** popup.css 432-446行目 dark ブロック削除 + modern block へ `--font-mono: ui-monospace, "Cascadia Mono", Consolas, "MS Gothic", "Noto Sans Mono", monospace;` 追加、`body[data-unipa-theme="modern"] { font-family: var(--font-mono); }`
- [ ] **Step 6:** `npm test` PASS
- [ ] **Step 7: Commit** `feat(settings): drop themeMode, popup dark vars; popup mono font`

### Task 3: theme.css — dark tokens 削除 + 色の !important 解除

**Files:**
- Modify: `src/content/css/theme.css` (33-57 dark block 削除 / 色 !important → 通常宣言 / トークンに `--unipa-font` 追加)
- Test: `tests/e2e/smoke.test.mjs` (dark テストをDR互換テストに差し替え — 下記 Task 5 と同一コミット可)

**規約 (exact):**
- 33-57行目の dark ブロック丸ごと削除
- 色 (color/background/border-color/color-scheme) の宣言から `!important` を剥がす。対象: 121-127 (wizard/dialog), 134-153 (button), 156-168 (tab)
- 剥がした宣言は `:where(...)` 形式に丸める (詳細度を app.css と同水準へ下げ、後読みで勝つ)
- 形系 (`border-radius`, `border-left*`, `box-shadow: none`, `backdrop-filter: none`, `border-style/width`) の `!important` は維持
- 108-113 accordion-summary の `border-color ... !important` → `!important` 剥がし (border-width/styleは維持)
- tokens block 末尾に `--unipa-font: ui-monospace, "Cascadia Mono", Consolas, "MS Gothic", "Noto Sans Mono", monospace;` 追加
- body font: `html.unipa-ext-active[data-unipa-theme="modern"] body { font-family: var(--unipa-font) !important; }`
- 拡張部品読みやすさ: 「is(--.unipa-dashboard, .unipa-update-wizard, .unipa-update-notice, #unipa-material-group-dialog, .unipa-row-card, .unipa-task-card)」{ `line-height: 1.6; font-variant-numeric: tabular-nums; }`

- [ ] **Step 1: e2e 先行 (RED)** — smoke.test.mjs の「ダーク」テストを削除し、次の 2 テストに差し替え (Task 5 の定義を Task 3 コミットに先取り):

```
test("既定はライトのみ: mode属性なし・面は自前light・フォントは等幅", ...)
  - html.dataset.unipaThemeMode === undefined
  - e2e-surface (.unipa-dashboard) backgroundColor === "rgb(253, 251, 255)"
  - document.body computed font-family が "Consolas" を含む
test("Dark Reader互換: 外部CSSの色は勝ち、形は負けない", ...)
  - page.addStyleTag(`html body .unipa-button { background: magenta !important; border-radius: 0 !important; } html body #e2e-surface { background: #2b2d42 !important; }`)
  - e2e-button computed backgroundColor === "rgb(255, 0, 255)"
  - e2e-button borderTopLeftRadius === "999px" (外部CSSに負けない)
  - e2e-surface backgroundColor !== "rgb(253, 251, 255)"
```

- [ ] **Step 2:** `npm run test:e2e` → 新テスト FAIL (dark attr が残る / 剥がす前の `!important` 版で背景が白固定)
- [ ] **Step 3:** theme.css 規約どおり改修
- [ ] **Step 4:** `npm test` + `npm run test:e2e` → 全 PASS
- [ ] **Step 5: Commit** `feat(theme): drop built-in dark, DR-overridable colors, mono font`

### Task 4: theme.css — 公式部品の MD3 着付け (形のみ)

**Files:**
- Modify: `src/content/css/theme.css` (新 section「公式部品」をファイル末尾に追加)
- Test: `tests/e2e/smoke.test.mjs` (FAKE_PORTAL に公式風部品追加 + アサート)

**規約 (exact):**
```
html.unipa-ext-active[data-unipa-theme="modern"] .ui-button   → border-radius: 999px !important; box-shadow: none !important;
html.unipa-ext-active[data-unipa-theme="modern"] .ui-tabs,
html... .ui-tabs .ui-tabs-nav                                  → border-radius: 16px / navの丸タブは radius 999px !important;
html... :is(.ui-inputfield, .ui-inputtextarea)                 → border-radius: 12px !important;
html... .ui-dialog                                             → border-radius: 20px !important; box-shadow: none !important; backdrop-filter: none !important;
html... .ui-widget                                             (drop-shadowを持つ正式部品) → box-shadow: none !important; (影全般は禁止で公式影も消す)
```
- 色系 (background/color/border-color) の宣言は公式部品へ一切書かない
- `.ui-menu-child` 等 dropdown は display/layout 触らない。必要なら radius のみ

- [ ] **Step 1:** FAKE_PORTAL に `<button class="ui-button" id="e2e-ui-button">公式</button><div class="ui-dialog" id="e2e-ui-dialog">dialog</div><input class="ui-inputfield" id="e2e-ui-input">` を追加し、モダンUIテストへ `uiButtonRadius === "999px"`, `uiDialogRadius === "20px"`, `uiInputRadius === "12px"`, `uiButtonShadow === "none"` を加算
- [ ] **Step 2:** `npm run test:e2e` → FAIL (公式部品が角丸0・影あり)
- [ ] **Step 3:** theme.css section 追記
- [ ] **Step 4:** `npm test` + `npm run test:e2e` → 全 PASS
- [ ] **Step 5: Commit** `feat(theme): shape official .ui-* parts (radius/pill, no site shadows)`

### Task 5: browser.mjs に複数拡張対応 (DR検証に必須)

**Files:**
- Modify: `tests/e2e/browser.mjs` (launchBrowser に `extraExtensionPaths = []` option)

**Interfaces:**
- Produces: `launchBrowser({ headless = false, extraExtensionPaths = [] })` → `--load-extension` と `--disable-extensions-except` を `${EXTENSION_PATH}`, ...extra の連結にする。既存呼出し (smoke/verify 系) は引数なしで従来動作

- [ ] **Step 1:** 変更 + `npm run test:e2e` 回帰 (全 PASS)
- [ ] **Step 2: Commit** `test(e2e): allow loading extra extensions next to the extension under test`

### Task 6: 実サイト検証 (Dark Reader 同梱) — コード実装でない確認タスク

**Files (一時):** `%TEMP%\opencode\dr_spike.mjs` (リポジに残さない)

- [ ] **Step 1:** Dark Reader を unpacked 化 (chrome web store crx取得→zip 受け渡し 解凍 or GitHub releases) し `%TEMP%\opencode\darkreader-unpacked\` 生成
- [ ] **Step 2:** `launchBrowser({ extraExtensionPaths: [DR_DIR] })` で `.pw-profile` を実サイトオープンし、page から `data-unipa-darkreader` 相当のDR存在確認 (`document.querySelector('.darkreader') || document.head.querySelector('[class*=darkreader]')`) + スクショ
  - 検証点: A) dashboard 等自部品が DR 色に染まる (当方light #fdfbff のまま残らない) B) radius 999px/12px は残る C) 公式 .ui-* が pill 化され公式影が消える D) menu/dropdown が開く (click)。DRが入手不可なら「ユーザの本物ChromeにDR=入れて確認」と代替し、スクショ無い旨を報告
- [ ] **Step 3:** DR なし実サイト (作業済 verify スクリプト流用) でライト配色・等幅が崩れてないか再スクショ
- [ ] **Step 4:** 問題あれば theme.css 微調整 → `npm test` + e2e → commit fix

### Task 7: 締め

- [ ] 全tests green + 実サイトスクショ提示
- [ ] `git log --oneline` 整理 & 表面diff確認 (不要fixture残骸なし)
- [ ] README等文書に「ダーク配色はDark Reader前提」と明記 (該当箇所があれば)
- [ ] manifest `version` は据え置き (更新案内バナーと混同しないため)
