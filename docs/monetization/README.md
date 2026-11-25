# k-smappyon 有料機能（BOOTH / Lemon Squeezy ライセンスキー認証）導入ガイド

本リポジトリには、**BOOTH（Cloudflare Workers 照合）** および **Lemon Squeezy（公式 License API）** の両方に対応したライセンスキー認証基盤（`src/shared/license.js`・`src/background/service_worker.js`・設定画面「ライセンス認証（Pro）」UI）を組み込んであります。

初期状態は `provider: "unconfigured"` のため、外部通信を一切行わず **全機能を無料開放** しています。

---

## 1. 方式 A：Lemon Squeezy を使う場合（サーバー構築不要）

1. Lemon Squeezy で商品を作成し、**Generate License Keys** を ON にする（アクティベーション上限 2〜3 端末推奨）。
2. `src/shared/license.js` の `DEFAULT_CONFIG` を編集する：
   ```js
   provider: "lemonsqueezy",
   lemonSqueezyStoreId: "<あなたの Store ID>",
   purchaseUrl: "https://<your-store>.lemonsqueezy.com/...",
   proFeatures: Object.freeze(["advanced_bg_slots"]), // 有料枠にする機能ID
   ```
3. `manifest.json` の `host_permissions` に `"https://api.lemonsqueezy.com/*"` を追記する。
4. Chrome Web Store 審査で「アプリ内購入あり」を申告し、`docs/store/PRIVACY_POLICY.md` のライセンス認証通信先を最新化する。

---

## 2. 方式 B：BOOTH + Cloudflare Workers を使う場合（日本の大学生向け）

BOOTH には標準のライセンス照合 API がないため、同梱の `cloudflare-worker-booth.js` を Cloudflare Workers（無料枠：1日10万リクエスト）へデプロイして照合します。

1. Cloudflare ダッシュボードで KV Namespace（例：`LICENSES`）を作成し、Worker へバインドする。
2. `docs/monetization/cloudflare-worker-booth.js` をデプロイし、シークレット環境変数 `ADMIN_TOKEN` を設定する。
3. 発行したシリアルキー（例：`KSMP-A1B2-C3D4-E5F6`）を KV へ登録し、BOOTH のダウンロード商品／シリアル配布でユーザーへ渡す。
4. `src/shared/license.js` の `DEFAULT_CONFIG` を編集する：
   ```js
   provider: "booth_worker",
   boothVerifyEndpoint: "https://<your-worker>.workers.dev/verify",
   purchaseUrl: "https://<your-shop>.booth.pm/items/<id>",
   proFeatures: Object.freeze(["advanced_bg_slots"]),
   ```
5. `manifest.json` の `host_permissions` に `"https://<your-worker>.workers.dev/*"` を追記する。

---

## 3. 設計・運営上の重要ガイドライン

- **無料／有料の線引き**：課題確認・ダッシュボード・下書き自動保護・基本ダークモード・2分割画面対応などの学習必須機能は無料に残し、高度なカスタム背景プリセット・追加テーマ機能など「あると嬉しい付加価値」を Pro 枠にすると学内コミュニティからの反発を防げます。
- **非公式拡張としての配慮**：大学公式ロゴ・公式システム機能の転売と誤解されないよう、販売ページにも「國學院大學非公式のクライアント表示改善ツール」であることを明記してください。
- **法務**：日本国内で有償販売する場合は特定商取引法に基づく表記（BOOTH 等のプラットフォーム非公開手続き活用可）と、所得要件を満たす場合の確定申告が必要です。
- **Public リポジトリと有料化**：コードが Public に公開される構成のため、クライアント側の機能ロックは「善意の利用者向けソフトペイウォール」として運用するのが現実的です。厳密な保護が必要な場合は有料判定モジュールのみ Private 管理またはサーバー処理へ分離してください。
