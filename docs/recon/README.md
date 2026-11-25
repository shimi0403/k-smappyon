# docs/recon/ — K-SMAPY 通信解析アーカイブ

他セッション(エージェント)が参照する際の約束事。

## 生成コマンド

```
npm run e2e:recon
```

- 実行のたびに上書きされる。セッション切れの場合はウィンドウ内で手動ログイン → 自動で続行。
- 巡回は **GET のみ**(提出など変更系 POST は踏まない)。

## ファイル

| ファイル | git | 内容 |
|---|---|---|
| `README.md` | 記録 | 本ドキュメント |
| `summary.md` | 記録 | 人が読むサマリ(上位API/巡回ページ一覧/拡張発の呼び出し) |
| `network.json` | **非記録** (機密のため) | 全生データ: pages / endpoints / pageErrors |

## network.json スキーマ

```jsonc
{
  "meta": { "startedAt", "durationMs", "pagesVisited", "xhrRequests", "sensitiveMasked": true },
  "pages":  [{ "pageIndex", "title", "finalUrl", "error?" }],
  "endpoints": [{
    "method",                     // GET/POST...
    "pathname",                   // クエリを除いたパス
    "statuses",                   // 観測されたHTTPステータス一覧
    "origins",                    // ksmapy-frame | subframe | extension-serviceworker | extension-frame | unknown
    "contentTypes",
    "sampleJsonShape",            // JSON応答のキー構成(深さ3まで)※取得できたもののみ
    "shapeCount",                 // 形状を採掘できた回数
    "callCount",                  // 総呼び出し回数
    "involvedPages"               // 呼ばれたページ数
  }],
  "pageErrors": [{ "seq", "message" }]
}
```

## マスク規則

- リクエスト時は `Authorization / Cookie / Set-Cookie / X-CSRF-Token` 系ヘッダを `<省略>`
- URL クエリの `token, code, SAMLRequest, RelayState, ticket, jwt, password, key, signature` を `<省略>`
- 外部ドメイン (`login.microsoftonline.com` など) はホスト名のみ(`<<external>>`)
- 拡張(service worker)発見用: `origins` に `extension-serviceworker` が付く
