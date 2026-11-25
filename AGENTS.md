# k-smappyon — エージェント指針

非公式 Chrome 拡張 (manifest v3)。対象: 学生ポータル K-SMAPYⅡ / UNIPA `ksmapy.kokugakuin.ac.jp`。**パスワード・個人情報を保存しない。**

## スキル (task 直前に読む)

| 局面 | スキル |
|---|---|
| 拡張コード変更全般 (MV3, SW, content script, タイマー, keepalive) | `chrome-extension-mv3` |
| UNIPA データ解析・スクレイピング・ログイン設計 | `unipa-jsf-scraping` |
| Web Store リリース直前 | `chrome-webstore-release` |

## 不変条件 (どこで破ってもいけない)

1. 版の真実は `manifest.json` (`package.json` は同期任意)。リリース bump = manifest。
2. 正規セレクタは `src/shared/selectors.js` に集約。ページ固有ハードコード禁止。
3. service worker からポータルへ直接 `fetch` しない (ViewState 競合 → 別画面エラー)。通信は keepalivePing 経由のページ内実行。
4. `chrome.storage.onChanged` 全タブブロードキャストは settings 系 key のみ。
5. `/webapi/**` の 401 は存在証明・非存在証明どちらにもならない。新エンドポイント発明禁止。根拠は APK 定数 or `docs/recon/`。
6. `docs/recon/network.json` は機密。**コミット禁止**。recon 巡回は GET のみ。
7. 保存ページ (`資料/clone/`) は実データ入り。commit 先の contamination 注意、配布 zip への混入禁止。
8. Jga 系ページ (タイマー等) の挙動変更はテスト先行 (`tests/e2e/` FAKE_PORTAL)。`page_bridge.js` の timer 中和対象には `submitAns` を含める。
9. 更新時の user-data (`autosaveEntries`, `submittedCache`, `questionnaireCourseMap` 等) は消さない。cache 清掃は `UPDATE_CACHE_KEYS` の範囲のみ。
10. 機能・UI・収集ロジックの変更後は、モック E2E に加え **Helium で K-SMAPY (`ksmapy.kokugakuin.ac.jp`) に実際にログインして動作確認する** (`browser.mjs` は Helium 優先、`npm run e2e:login` または Playwright MCP 経由で確認)。

## テストコマンド

```
npm test          # offline unit (node --test tests/*.test.mjs)
npm run test:e2e  # Playwright smoke (tests/e2e/smoke.test.mjs, browser.mjs で Helium 優先起動)
npm run e2e:login # Helium で実ログインし .pw-profile にセッション保存
npm run pack      # 配布 zip (scripts/package.mjs)
npm run e2e:recon # GET 巡回 + network.json 生成 (非コミット)
```

## 配布前

`docs/extension-checklist.md` を全消し込みする (品質基準 / 版 / 更新経路 / permissions / zip 監査 / listing / rollout)。
