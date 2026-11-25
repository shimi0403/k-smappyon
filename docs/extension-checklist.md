# k-smappyon 拡張チェックリスト

作業者 (人/エージェント) が各局面で通す最小統合チェック。詳細は `.opencode/skills/` の各 SKILL.md 参照。

## 1. 開発時 (MV3 / 挙動変更)

- [ ] `npm run check` + `npm test` + `npm run test:e2e` pass + Helium 実機ログイン確認 (変更後)
- [ ] SW 常駐化していない (定期処理 = `chrome.alarms`, clamp 5–30分)
- [ ] async メッセージ応答箇所は listener `return true`
- [ ] MAIN world に `chrome.*` API を足していない (bridge は CustomEvent + 属性 JSON)
- [ ] JSF 再描画への耐性: 中和は 3層 (即時 + 200ms keeper + MutationObserver 再要求)。resume 可能 (`originalTimerFns` 復元)
- [ ] timer 中和対象に `submitAns` を含む (`page_bridge.js`)
- [ ] ハードコード禁止 (`src/shared/selectors.js` に追記)
- [ ] `storage.onChanged` ブロードキャストは settings key のみ
- [ ] ポータルへの直接 fetch を SW に書いていない

## 2. 解析時 (UNIPA / recon)

- [ ] 新エンドポイントに根拠あり (APK 文字列定数 / `docs/recon/` 実測)。`/webapi` 401 は非証拠
- [ ] 巡回は `npm run e2e:recon` (GET のみ)
- [ ] `network.json` コミットしない (機密)。マスク規則遵守
- [ ] アンケート状態判定は文言 (`回答済`/`回答中`/`未回答`)。クラス名判定禁止
- [ ] パスワード保存なし。ログイン再試行は 1 回
- [ ] 複数タブ (別画面) 状態で通信しない

## 3. リリース時 (Chrome Web Store)

### 品質・版
- [ ] `npm run check` / `npm test` / `npm run test:e2e` 全 pass + Helium 実機ログイン確認
- [ ] `manifest.json` `version` bump (配布版の真実)
- [ ] `src/welcome/welcome.js` (`RELEASE_NOTES`) / `src/welcome/welcome.html` / `src/content/update_notice.js` の3ファイルに新版 note を同期
- [ ] 更新経路: UPDATE_CACHE_KEYS = cache のみ、user-data (autosave・submittedCache・courseMap・hiddenPortalItems・customBgImage 等) 保存、update notice 一度だけ

### 権限・声明
- [ ] permissions (`alarms`, `downloads`, `storage`) / host_permissions の理由文が single-purpose 声明と一致していること（特に `downloads` = 授業資料一括DLのファイル名整理）
- [ ] MAIN world (`page_bridge.js`) 理由文 one-liner 準備 ("ページ内タイマー制御のため")
- [ ] remote code 零 (外部 URL から script / コード fetch なし)、`web_accessible_resources` matches 1 ホスト narrow

### 包
- [ ] `npm run pack` のみ使用 (手動圧縮禁止)
- [ ] zip 解凍監査: `node_modules` / `tests` / `docs` / `資料` / `menu-diag.log` / `recon-run.log` / `k-smappyon-userscript.zip` / `.pem` / `network.json` **未在**
- [ ] zip 直下に `manifest.json`、`src/` 全部、`icons/` 4 サイズ + inactive 実在
- [ ] `manifest.json` に秘密鍵が紛れ込んでいない

### listing・展開
- [ ] 短い説明 132 字内
- [ ] What's new 更新、version 表示入 screenshots recapture
- [ ] staged rollout (小 % 開始)、現行版 unlist 禁止、旧 approved zip 保持
- [ ] 実審査に数日見込みを入れる

reject 時: unlist せず修正 → 再 submit。
