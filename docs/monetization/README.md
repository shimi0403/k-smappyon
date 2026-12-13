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

人気ツール系商品（ソフトウェアカテゴリ上位）の型に合わせてあります（冒頭1行で定義→ベネフィット→前提条件→手順→機能詳細→注意・規約→サポート）。

### ショップ紹介文
```text
國學院大學 K-SMAPYⅡ の表示改善拡張「k-smappyon」の Pro ライセンス配布ショップです。
課題管理などの学習機能はすべて無料。Pro は見た目と集約の3機能だけ、買い切り ¥500 です。
※ 本ツールは國學院大學および K-SMAPYⅡ の公式・公認拡張機能ではありません。
```

### 商品名
```text
【Chrome拡張】k-smappyon Pro シリアルキー（買い切り・最大3台まで）
```

### 商品説明文
```text
K-SMAPYⅡ の「未提出課題が埋もれて見逃す」「締切に気づくのが遅い」をなくすための非公式 Chrome 拡張機能「k-smappyon」の Pro キーです。

課題・アンケート・テストを一画面に集約する学習ダッシュボード、カスタムカラーテーマ、カスタム背景画像の3機能を解放します。学習に必須の機能はすべて無料で、Pro は見た目と集約だけ。サブスクリプションではなく買い切りです。

■ Proで解放される機能（無料でも30秒プレビュー可）
・学習ダッシュボード
　未提出課題・未回答アンケート・未受験テスト・出席注意を一画面に集約。期限順に並ぶので「今日やること」が一目で分かります。
・カスタムカラーテーマ（5プリセット＋4色自由配色）
　ポータル全体の配色をプリセットまたは自由な4色で変更。ライト/ダーク/OS連動にも追従します。
・カスタム背景画像（端末内画像・ぼかし・暗さ・自動配色）
　お好みの画像を背景に設定。画像から自動で配色を生成することもできます。

※ 以下はすべて無料で使えます（Pro不要）
課題・テスト管理（重要タブ統合・提出済みキーワード検索・「履修授業の掲示」タブ）／授業資料の一括ダウンロード／テスト画面のコピペ有効化／長文下書きの自動保存と離脱ガード／基本ダークモード／2分割画面対応

■ 前提条件
・対応ブラウザ：Chrome および Chromium 系ブラウザ（Microsoft Edge 等）／PC版ポータル用です
・拡張機能本体は Chrome Web Store から無料で入手してください（本商品はシリアルキーの配布のみで、拡張機能のダウンロードは含まれません）
・買い切り ¥500（追加料金・サブスクリプションなし）／1つのキーで最大3台まで認証可（設定画面から解除して別端末へ移行できます）
・キーは注文ごとに1回だけ自動発行され、受け取り後に画面に1回だけ表示されます。必ず控えてから閉じてください

■ 受け取り・認証の流れ
1. 購入後、BOOTHから案内ファイル（zip）をダウンロードします。
2. ファイル内の専用ページに注文番号・確認コード・購入者メールアドレスを入力すると、シリアルキー（KSMP-XXXX-XXXX-XXXX）が自動発行されます（反映まで1〜5分ほどかかる場合があります）。
3. Chrome Web Store の k-smappyon（Proビルド）の設定画面上部にある認証欄へキーを入力すると、即座に解放されます。

■ 機能詳細
【学習ダッシュボード】
・未提出課題、未回答アンケート、未受験テスト、出席注意をタブと件数パネルで集約
・期限順ソート、提出・回答済みの検索、完了履歴の整理に対応
・表示内容（件数パネル／課題／アンケート／お知らせ／出欠／時間割・成績／完了履歴）は設定で個別にON/OFF可能

【カスタムカラーテーマ】
・5プリセット＋4色（表面・文字・アクセント等）の自由配色
・ライト/ダーク/OS連動の切り替えと連動。Dark Reader 等の外部拡張が有効な場合はそちらを優先します

【カスタム背景画像】
・端末内の画像を設定（サーバーへの送信・保存なし。設定はブラウザ内にのみ保存されます）
・ぼかし・暗さの調整、画像からの自動配色生成に対応

■ 注意事項・既知の制限
・デジタル商品の性質上、シリアルキー発行後の返金には対応できません
・キーを控え忘れた場合は、BOOTHの取引メッセージからご連絡ください（再発行の可否は注文状況を確認のうえ判断します）
・K-SMAPYⅡ 側の仕様変更により、一部機能が動作しなくなる場合があります
・本ツールは國學院大學および K-SMAPYⅡ の公式・公認拡張機能ではありません。大学のロゴや公式機能の販売ではありません

■ 利用規約
・シリアルキーおよび案内ファイルの第三者への譲渡・再配布・共有は禁止します
・認証は1キー最大3台まで。設定画面からいつでも解除でき、解除した枠は別端末で再利用できます

■ サポート
・お困りの際はBOOTHの取引メッセージへご連絡ください。拡張機能内の機能一覧ページ（features.html）もあわせてご参照ください
・本ページの記載は v2.5.2 時点の内容です。機能の更新に伴い内容が変わる場合があります
```

### 残タスク（画像・出品前チェック）
- [ ] 商品画像の最終決定（後回し中・2026-12-13 決定）: BOOTH用サムネイル（正方形カバー）と本文画像（スクリーンショット）を確定する。候補は既存スクショ5枚（`dist/store-screenshots/`）の流用 / 実機新規撮影 / サムネイル合成。出品前に文言とあわせて確定すること
- [x] 販売価格 ¥500 を BOOTH 商品設定に反映する（2026-12-13 反映済み。商品名・説明文も同日更新済み）
