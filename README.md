# k-smappyon

國學院大學の学生ポータル **K-SMAPYⅡ（UNIPA）** を見やすく・使いやすく整える非公式 Chrome 拡張機能（Manifest V3）です（Chrome Web Store にも同様の拡張機能を公開しています）。

> **免責事項**: 本拡張機能は國學院大學および K-SMAPYⅡ の公式・公認ツールではありません。

## 主な機能（GitHub 版は全機能無料・認証不要）

- **課題・テスト・掲示管理**: 重要タブ統合、提出済みキーワード検索、「履修授業の掲示」タブ、個別非表示＋取り消しトースト、全科目巡回
- **授業・資料・入力サポート**: 授業ボックス表示＆科目色分け、時間割色分け、クラスプロファイル左メニュー強化、授業資料の科目別一括 DL、テスト画面のコピペ有効化、長文下書き自動保存＆離脱ガード、深夜停止画面の起案メモ
- **学習ダッシュボード**: 未提出課題・未回答アンケート・未受験テスト・出席注意・提出済み履歴を一画面に集約（サイズ 3 段階切替［小／標準／大］・下端ドラッグリサイズ対応）
- **テーマ・操作性**: ライト／ダーク／OS連動テーマ、カスタムカラー（5プリセット＋4色自由配色・ホバー色連動）、カスタム背景画像（サイズ外配置＆ぼかし補完・マウス移動／ホイール拡縮・OKLCH 自動配色）、2分割画面対応、ショートカット（`g h` / `g p` / `/`）、機能一覧ページ（`features.html`）

※ Chrome Web Store 配布版（Pro ビルド）では、上記のうち「学習ダッシュボード・カスタムカラー・カスタム背景画像」のみ Pro 対象（未認証時は 30 秒プレビュー可・既存ユーザーは自動認証）となります。

## スクリーンショット（v2.5.4）

※ 画面内の氏名・学籍番号は非表示にし、科目名・教員名・課題名等はすべて仮文言へ置換しています。

### Before / After 比較（ホーム画面）
| Before（拡張機能 OFF） | After（拡張機能 ON・ライト＋ダッシュボード） |
|---|---|
| ![Before](docs/screenshots/01-before-vanilla.jpg) | ![After](docs/screenshots/02-after-light-dashboard.jpg) |

### ダークモード & カスタムカラー（画像なし）
| ダークモード | 抹茶プリセット | ネイビー（ダーク） |
|---|---|---|
| ![ダークモード](docs/screenshots/03-dark-mode.jpg) | ![抹茶](docs/screenshots/04-color-matcha.jpg) | ![ネイビー](docs/screenshots/05-color-navy.jpg) |

### 背景画像 & OKLCH 自動配色・他ページ（Pro 対象機能含む）
| 壁紙＋自動配色（ライト） | 壁紙＋自動配色（ダーク） |
|---|---|
| ![壁紙ピンク](docs/screenshots/06-bg-pink-auto.jpg) | ![壁紙夜空電車](docs/screenshots/07-bg-train-auto.jpg) |

| サイズ外配置＋ぼかし補完 | クラスプロファイル（壁紙＋自動配色） | 時間割表（科目色分け＋壁紙） |
|---|---|---|
| ![ぼかし補完](docs/screenshots/08-bg-blur-extend.jpg) | ![クラスプロファイル](docs/screenshots/09-class-profile-bg.jpg) | ![時間割表](docs/screenshots/10-timetable-bg.jpg) |

## プライバシーと安全性

- **パスワード・認証情報・個人情報は一切保存・外部送信しません。**
- 設定・非表示項目・下書き・背景画像等はすべてブラウザ端末内（`chrome.storage.local`）にのみ保存されます（Pro 認証を利用する場合のみ、ライセンスキーと端末識別子が認証サーバーへ送信されます）。
- 詳細は [プライバシーポリシー](docs/store/PRIVACY_POLICY.md) をご覧ください。

## 開発・ビルドコマンド

```bash
npm install
npm run check           # JS 構文 + JSON 検証
npm test                # オフライン単体テスト (node --test)
npm run test:e2e        # Playwright E2E スモークテスト
npm run pack            # GitHub 向け（認証なし版）zip 生成 (dist/)
npm run pack:pro        # Chrome Web Store 向け（Pro 認証あり版）zip 生成 (dist/)
```

## インストール（開発者モード）

1. Chrome / Chromium 系ブラウザで `chrome://extensions` を開く
2. 右上の「デベロッパー モード」を ON にする
3. 「パッケージ化されていない拡張機能を読み込む」からこのリポジトリのルートフォルダを選択する
