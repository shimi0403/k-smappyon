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
4. BOOTH 配布用のシリアルキーを手動発行する場合（1 件〜最大 50 件まとめて発行）：
   ```bash
   curl -X POST "https://<your-worker>.workers.dev/admin/issue" \
     -H "Authorization: Bearer <ADMIN_TOKEN>" \
     -H "Content-Type: application/json" \
     -d '{"count": 20, "maxInstances": 3}'
   ```
   - 端末数上限は `maxInstances: 3` です。拡張機能側で「認証を解除」を押すと `POST /deactivate` が呼ばれ、KV からその端末枠が返却されます。
5. `src/shared/license.js` の `DEFAULT_CONFIG` を本番設定に切り替える（公開リポジトリでは `config/pro.local.json` + `npm run pack:pro` で分離可能）：
   ```js
   provider: "booth_worker",
   boothVerifyEndpoint: "https://<your-worker>.workers.dev/verify",
   purchaseUrl: "https://<your-shop>.booth.pm/items/<id>",
   ```
   ※`purchaseUrl` に HTTPS URL を設定すると、未認証ユーザーの設定画面上部に自動で「Proを購入」リンクが表示されます。
6. `manifest.json` の `host_permissions` に `"https://<your-worker>.workers.dev/*"` を追記し、`npm run pack:pro` で配布 zip を生成する。

---

## 1-B. シリアルキー自動発行（GAS ＋ 専用受け取りページ `/claim`）

BOOTH の注文通知メールを Google Apps Script（GAS）で検知し、購入者が注文番号から自動で `KSMP-XXXX-XXXX-XXXX` を受け取れる構成です。

1. **受け取りページ用の確認コードを設定する（不正取得防止）**:
   ```bash
   npx wrangler secret put CLAIM_PASSCODE
   npx wrangler deploy
   ```
   ※確認コードは購入者だけがダウンロードできる `docs/購入メッセージ.zip` 内に記載します（`.gitignore` 対象）。
   ※確認コードは32文字以上のランダム文字列を推奨します。未設定時は受け取り機能自体が無効になります（フェイルクローズ）。
   ※確認コードは全購入者共通のため、GAS が注文メールから購入者メールアドレスを抽出できた注文ではメールアドレス一致も必須とします。抽出できない注文は確認コードのみに依存する点にご注意ください。
   ※Worker 内のレート制限は isolate 単位の簡易実装です。厳密な上限が必要な場合は Cloudflare ダッシュボードの WAF レートリミティングルール（`POST /claim` 対象）を併用してください。
2. **GAS を設定する**:
   - BOOTH の通知メールを受信する Google アカウントで [Google Apps Script](https://script.google.com/) の新規プロジェクトを作成し、[gas-booth-order-sync.gs](gas-booth-order-sync.gs) の内容を貼り付けます。
   - 「プロジェクトの設定 > スクリプト プロパティ」に以下を追加します：
     - `WORKER_BASE_URL`: `https://<your-worker>.workers.dev`
     - `ADMIN_TOKEN`: Worker に設定したものと同じ管理者トークン
     - `TARGET_ITEM_KEYWORD`: （必須）対象商品名に含まれるキーワード（例：`k-smappyon`）
   - エディタ上で `setupTrigger` を 1 回実行し、Gmail 権限の許可と 5 分おきの自動実行トリガーを登録します。
3. **BOOTH のダウンロードファイルを差し替える**:
   - `docs/購入メッセージ.txt` に受け取りページ URL（`https://<your-worker>.workers.dev/claim#code=<CLAIM_PASSCODE>`）と確認コードを記載し、`docs/購入メッセージ.zip` へ圧縮して BOOTH 商品のダウンロードファイルに登録します。`#code=` はフラグメントのためサーバーログには残りません。
   - 購入者は注文番号と確認コード（登録がある場合は購入者メールアドレス）を入力すると、その場で 1 回限りシリアルキーを受け取れます。

---

## 2. 参考：Lemon Squeezy を使う場合

Lemon Squeezy を使う場合は、`provider: "lemonsqueezy"`・`lemonSqueezyStoreId`・`purchaseUrl` を `DEFAULT_CONFIG` に設定し、`manifest.json` の `host_permissions` に `"https://api.lemonsqueezy.com/*"` を追記してください。

---

## 3. 設計・運営上の重要ガイドライン

- **無料／有料の線引き**：課題確認・課題検索・テストコピペ解除・提出済み課題検索・下書き自動保護・基本ダークモード・2 分割画面対応などの学習必須機能は無料に残し、カスタムテーマ・カスタム背景・学習ダッシュボードの常時適用を Pro 枠としています。
- **非公式拡張としての配慮**：大学公式ロゴ・公式システム機能の転売と誤解されないよう、BOOTH 販売ページにも「國學院大學非公式のクライアント表示改善ツール」であることを明記してください。
- **法務**：日本国内で有償販売する場合は特定商取引法に基づく表記（BOOTH の発送元・連絡先非公開設定を活用可能）と、所得要件を満たす場合の確定申告が必要です。
- **Public リポジトリと有料化**：ソースコードが Public に公開される構成のため、クライアント側の機能ロックは「善意の利用者向けソフトペイウォール」として運用するのが現実的です（シリアルキーの生成・検証自体は Cloudflare Workers ＋ KV と `ADMIN_TOKEN` によりサーバー側で保護されています）。

---

## 4. BOOTH ショップ・商品ページ用テキスト（コピペ用）

### ショップ紹介文
```text
國學院大學 K-SMAPYⅡ の表示改善拡張「k-smappyon」の Pro ライセンス配布ショップです。
※ 本ツールは國學院大學および K-SMAPYⅡ の公式・公認拡張機能ではありません。
```

### 商品名
```text
k-smappyon Pro シリアルキー（Chrome 拡張機能）
```

### 商品説明文
```text
國學院大學 K-SMAPYⅡ の画面を整えて使いやすくする非公式 Chrome 拡張機能「k-smappyon」の Pro 機能解放用シリアルキーです。

■ Pro で解放される機能（無料でも 30 秒プレビュー可）
・学習ダッシュボード（未提出課題・未回答アンケート・未受験テストを一画面に集約）
・カスタムカラーテーマ（5 プリセット＋4 色自由配色）
・背景画像カスタマイズ（端末内画像・ぼかし・暗さ・自動配色）

※ 課題管理・提出済み検索・履修授業の掲示・テストコピペ解除・下書き自動保護・基本ダークモード等の学習機能はすべて無料で利用できます。

■ 受け取り・認証の流れ
1. 購入後、BOOTH から案内ファイル（zip）をダウンロードします。
2. ファイル内の専用ページに注文番号・確認コード・購入者メールアドレスを入力すると、シリアルキー（KSMP-XXXX-XXXX-XXXX）が自動発行されます（反映まで 1〜5 分ほどかかる場合があります）。
3. 拡張機能の設定画面上部にシリアルキーを入力すると即座に解放されます。

■ ご利用条件・ご注意
・買い切り（1 つのキーで最大 3 台まで認証可／設定画面から解除して別端末へ移行可）。
・デジタル商品の性質上、シリアルキー発行後の返金には対応できません。
・本ツールは國學院大學および K-SMAPYⅡ の公式・公認拡張機能ではありません。
・K-SMAPYⅡ 側の仕様変更により一部機能が動作しなくなる場合があります。
```
