# k-smappyon 有料機能（BOOTH + Cloudflare Workers ライセンスキー認証）導入ガイド

本リポジトリには、**BOOTH（Cloudflare Workers 照合）** および Lemon Squeezy に対応したライセンスキー認証基盤（[license.js](../../src/shared/license.js)・[service_worker.js](../../src/background/service_worker.js)・設定画面上部の簡単ライセンス入力枠＆「ライセンス管理（Pro）」）を組み込んであります。

- **現在の Pro 対象機能（`proFeatures`）**: `["custom_theme", "custom_bg", "dashboard"]`（カスタムカラー・背景画像・学習ダッシュボード）
- **未認証時の挙動**: 上記 3 機能は **30 秒プレビューのみ利用可能**（常時適用・ダッシュボードの直行/出力操作のみ Pro 認証で解放）。授業管理や課題検索、テスト画面コピペ有効化、提出済み課題検索などの学習必須機能はすべて無料で利用できます。
- **現在の状態**: `provider: "unconfigured"` のため、外部通信を一切行わず未認証＝30 秒プレビュー限定モードで安全に動作します。

---

## 1. BOOTH + Cloudflare Workers 導入手順（推奨）

BOOTH には標準のライセンス照合 API がないため、同梱の [cloudflare-worker-booth.js](cloudflare-worker-booth.js) と [wrangler.toml.example](wrangler.toml.example) を Cloudflare Workers（無料枠：1日10万リクエスト）へデプロイして照合します。

1. `docs/monetization/wrangler.toml.example` を `wrangler.toml` としてコピーする（公開リポジトリにする場合も KV ID 程度であれば問題ありませんが、`ADMIN_TOKEN` は必ずシークレット管理にしてください）。
2. KV Namespace を作成して `wrangler.toml` の `id` を設定する：
   ```bash
   npx wrangler kv namespace create LICENSES
   ```
3. 管理者トークンを登録して Worker をデプロイする：
   ```bash
   npx wrangler secret put ADMIN_TOKEN
   npx wrangler deploy
   ```
4. BOOTH 配布用のシリアルキーを 1 件〜最大 50 件まとめて発行する（出力された `KSMP-...` キー群を BOOTH のシリアルコード配布機能へ登録）：
   ```bash
   curl -X POST "https://<your-worker>.workers.dev/admin/issue" \
     -H "Authorization: Bearer <ADMIN_TOKEN>" \
     -H "Content-Type: application/json" \
     -d '{"count": 20, "maxInstances": 3}'
   ```
   - 端末数上限は `maxInstances: 3` です。拡張機能側で「認証を解除」を押すと `POST /deactivate` が呼ばれ、KV からその端末枠が返却されます。
5. `src/shared/license.js` の `DEFAULT_CONFIG` を本番設定に切り替える：
   ```js
   provider: "booth_worker",
   boothVerifyEndpoint: "https://<your-worker>.workers.dev/verify",
   purchaseUrl: "https://<your-shop>.booth.pm/items/<id>",
   ```
   ※`purchaseUrl` に HTTPS URL を設定すると、未認証ユーザーの設定画面上部に自動で「Proを購入」リンクが表示されます。
6. `manifest.json` の `host_permissions` に `"https://<your-worker>.workers.dev/*"` を追記し、`npm run pack` で配布 zip を再生成する。

---

## 2. 参考：Lemon Squeezy を使う場合

Lemon Squeezy を使う場合は、`provider: "lemonsqueezy"`・`lemonSqueezyStoreId`・`purchaseUrl` を `DEFAULT_CONFIG` に設定し、`manifest.json` の `host_permissions` に `"https://api.lemonsqueezy.com/*"` を追記してください。

---

## 3. 設計・運営上の重要ガイドライン

- **無料／有料の線引き**：課題確認・課題検索・テストコピペ解除・提出済み課題検索・下書き自動保護・基本ダークモード・2 分割画面対応などの学習必須機能は無料に残し、カスタムテーマ・カスタム背景・学習ダッシュボードの常時適用を Pro 枠としています。
- **非公式拡張としての配慮**：大学公式ロゴ・公式システム機能の転売と誤解されないよう、BOOTH 販売ページにも「國學院大學非公式のクライアント表示改善ツール」であることを明記してください。
- **法務**：日本国内で有償販売する場合は特定商取引法に基づく表記（BOOTH の発送元・連絡先非公開設定を活用可能）と、所得要件を満たす場合の確定申告が必要です。
- **Public リポジトリと有料化**：ソースコードが Public に公開される構成のため、クライアント側の機能ロックは「善意の利用者向けソフトペイウォール」として運用するのが現実的です（シリアルキーの生成・検証自体は Cloudflare Workers ＋ KV と `ADMIN_TOKEN` によりサーバー側で保護されています）。
