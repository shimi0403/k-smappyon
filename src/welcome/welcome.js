(() => {
  "use strict";

  const constants = globalThis.UnipaExt?.constants || {};
  const UPDATE_NOTICE_KEY = constants.storageKeys?.updateNotice || "ksmappyon.update.notice";
  const SETTINGS_KEY = constants.storageKeys?.settings || "unipa.settings";
  const LICENSE_KEY = constants.storageKeys?.licenseState || "ksmappyon.license.state";
  const RELEASE_NOTES = Object.freeze({
    "2.5.4": Object.freeze({
      message: "k-smappyon 2.5.4 に更新しました。学習ダッシュボードのサイズ調整、壁紙のぼかし補完・マウス操作、OKLCH 自動配色の品質改善を行いました。",
      features: Object.freeze([
        "学習ダッシュボードのサイズ統一：他要素に揃えた「標準」と 3 段階切替（小 / 標準 / 大）・下端ドラッグリサイズに対応",
        "背景画像の拡張配置・ぼかし補完：サイズ外移動と縮小時をぼかしレイヤー＋軸別フェードで自然に補完",
        "壁紙のマウス直接操作：ドラッグ移動・ホイール拡縮・ダブルクリックリセットをポップアップと設定タブに追加"
      ]),
      fixes: Object.freeze([
        "OKLCH 色空間による自動配色へ刷新し、本文・アクセント・muted 文字色のコントラストを強化",
        "カスタムテーマ時のホバー色 (--unipa-primary-hover) をテーマ色ベースで導出するよう修正",
        "キーボード操作・アクセシビリティ・各種 UI 細部および設定・トグルの整理を実施"
      ])
    }),
    "2.5.3": Object.freeze({
      message: "k-smappyon 2.5.3 に更新しました。設定画面の整理と使いやすさの改善を行いました。",
      features: Object.freeze([
        "設定画面の整理：外観・配色と背景画像を分離し、説明文を簡潔化",
        "表示トグルの統一：公式要素は「ONで非表示」に統一",
        "導入・更新案内の刷新：初回導入時と更新時の案内を簡潔に整理"
      ]),
      fixes: Object.freeze([
        "同名・別期限の課題が統合されて消える不具合を修正",
        "背景画像時のメニュー透過・課題詳細コピー位置などUI細部を改善",
        "回答タイマー停止・シラバス通知音を廃止し、本文検索に上限を追加",
        "下書き保存の読取保護と複数タブ時の通信制御を強化"
      ])
    }),
    "2.5.2": Object.freeze({
      message: "k-smappyon 2.5.2 を公開しました。<br>UI 刷新（デジタル庁デザインシステム準拠）、設定の「変更済みのみ」フィルタ、トグル視認性改善、文言整理を行いました。",
      features: Object.freeze([
        "UI 刷新（DADS 準拠）：設定画面・更新履歴・機能一覧の配色とレイアウトを統一しました。",
        "「変更済みのみ」フィルタ：既定値から変更した設定だけを絞り込めます。",
        "文言と導線の整理：ライセンス案内・機能説明・各種ラベルを簡潔に整えました。"
      ]),
      fixes: Object.freeze([
        "トグルスイッチの視認性とマスタースイッチの配置を改善しました。",
        "授業掲示へのコース教材混入と不要なスタイル重複を修正しました。",
        "3 台上限カウント用の端末識別子と BOOTH 自動発行連携に対応しました。"
      ])
    }),
    "2.5.1": Object.freeze({
      message: "k-smappyon 2.5.1 を公開しました。<br>UI 刷新（デジタル庁デザインシステム準拠）、設定の「変更済みのみ」フィルタ、上部タブ切替、「履修授業の掲示」タブ、自動ログアウト対策、既存ユーザー向け Pro 自動認証を追加しました。",
      features: Object.freeze([
        "「履修授業の掲示」タブ：履修科目の掲示だけをまとめて表示します。",
        "上部タブの個別切替：各タブを個別に ON/OFF できます。",
        "UI 刷新＆変更済みフィルタ：デザインと文言を整理し、変更した設定だけを絞り込めます。",
        "既存ユーザー向け Pro 自動認証：キー入力なしで Pro 機能を利用できます。"
      ]),
      fixes: Object.freeze([
        "自動ログアウトの頻発を抑えるよう復帰処理を安定化しました。",
        "更新案内中の課題検索同時起動や授業掲示への教材混入を修正しました。",
        "トグルスイッチの視認性・授業掲示の取得漏れ・タブ切替挙動を改善しました。"
      ])
    }),
    "2.5": Object.freeze({
      message: "k-smappyon 2.5 を公開しました。<br>テスト画面のコピペ有効化、提出済み検索、機能一覧ページ、Pro 認証を追加しました。",
      features: Object.freeze([
        "テスト画面のコピペ有効化：選択・コピー・貼り付け制限を解除します。",
        "提出済み課題のキーワード検索：課題名・科目・本文・添付名で絞り込めます。",
        "機能一覧ページ（features.html）：全機能を検索・一覧で確認できます。",
        "Pro プレビュー＆認証枠：30 秒プレビューと上部認証枠を追加しました。",
        "初回スポットライト：導入時に右上の pyon ボタンを案内します。"
      ]),
      fixes: Object.freeze([
        "Pro プレビュー終了後に標準テーマへ戻らない不具合を修正しました。",
        "「等幅フォント」をテーマ設定の下部へ移動しました。",
        "セレクタ整理・詳細キャッシュ反映・端末解除（/deactivate）に対応しました。"
      ])
    }),
    "2.4": Object.freeze({
      message: "k-smappyon 2.4 を公開しました！<br>ポータル重要タブ・学習ダッシュボードの大幅刷新、カスタム配色・背景画像カスタマイズ、設定画面の全面整理に加え、収集精度・安定性の不具合を多数修正しました。",
      features: Object.freeze([
        "重要タブの直行ショートカット：ポータル重要タブ列の右側に「掲示」「クラスプロファイル」「アンケート」「課題検索」ボタンを追加",
        "重要タブへの未対応集約と拡張タブ：未提出課題・未回答アンケート・未受験テストを重要タブ最上部へ統合表示し、専用アイコン付きの「テスト」「提出・回答済み」「非表示」タブを追加（未提出への戻し・個別復元対応）",
        "日表示・掲示の個別非表示と元に戻すトースト：重要タブの掲示行に加え、日表示の終日予定（リンク有無とも）や授業カード内掲示にも非表示ボタンを追加し、右下の「元に戻す」トーストで即時復元可能に",
        "時間別授業のボックス表示と補助機能：時間割のマルチカラム表示（1〜10列・列数に応じた自動密度調整）、曜日見出しの件数バッジ、授業名・教員名コピー補助ボタン、授業カード内ボタンのアイコン化を追加",
        "ホーム日付横の件数バッジと月表示タブ切替：ホーム日付の凹凸影を除去して右横に未提出・未回答・未受験の件数バッジを配置し、スケジュールの「月」表示タブの表示切替を追加",
        "学習ダッシュボードの刷新と未受験テスト統合：2カラム均等グリッド・角丸なしのフラット枠へ刷新し、未受験テストの自動収集・統合表示、緊急フィルタ（48時間以内等）、セクション開閉記憶、カード上の直行・完了・非表示操作を追加",
        "複数ページの自動巡回走査：課題・テスト・アンケート一覧が複数ページにわたる場合、次ページを自動巡回して全ページ分の項目を統合保持する機能を追加",
        "クラスプロファイル強化とWeb Learningカード化：左パネルの曜日一括即時展開・選択中科目の即時ハイライト・文字サイズ調整（12〜22px）・空曜日自動非表示・時限／VODバッジ整形と、Web Learningボタン群の3カラムカード化を追加",
        "課題詳細コピーと授業資料の自動整理DL：課題提出画面の課題名・期限・本文・添付ファイル名・文字数制限のワンクリックコピーと、授業資料一括DL時のフォルダ自動振り分け（科目別リネーム保存）・DL済み履歴バッジを追加",
        "上部メニューの改善とクイック直行ボタン：上部メニューの重複見出しを省いた縦リスト整形・ホバー展開改善と、時間割・成績・出欠・シラバスへのクイック直行ボタンを追加",
        "カスタムカラーテーマ（5プリセット＋4色設定）：抹茶・桜・ネイビー・モノクロ・ミッドナイトの5プリセットと背景・パネル・文字・アクセントの4色自由配色を追加",
        "カスタム背景画像・パネル半透明化・自動配色：端末内保存の背景画像設定、暗さ・ぼかし・パネル不透明度調整、画像の色味からの自動テーマ配色生成を追加（課題提出・アンケート回答画面含む）",
        "公式「テーマ設定」タブへの統合と等幅フォント独立化：K-SMAPY公式設定の「テーマ設定」タブ内にテーマ・カスタムカラー・背景画像・科目色分け設定を統合し、等幅フォントを独立トグル化",
        "キーボードショートカット：g h（ホーム）、g p（クラスプロファイル）、/（検索・フィルタへフォーカス）を追加（入力欄フォーカス中は誤動作を防止）",
        "ログイン救済とタイムアウト自動復帰：ログイン直後の真っ白画面フリーズ救済、別タブでログイン完了時の古いログインタブ自動閉鎖、タイムアウト画面からの自動ログイン画面復帰を追加",
        "停止画面の起案メモと回答タイマー・文字数カウンター強化：深夜メンテナンス画面で保存済み課題内容・添付情報・文字数を確認しながら下書きできるUIへ強化し、回答タイマーの自動提出処理中和と文字数カウンターの制限警告表示を追加",
        "設定画面の操作性向上：設定検索・ON件数表示・下部保存バー＆元に戻す（Undo）・ストレージ使用量メーターを追加",
        "バックアップ対象の拡充と設定のみ初期化：バックアップ／復元に非表示項目・カスタム背景画像を追加し、ユーザーデータを残したまま設定のみ戻せる「設定を初期化」ボタン（Undo対応）を追加",
        "ローカル下書き自動保護と未保存離脱ガード：課題・アンケート・テスト記述欄の入力を端末内へ自動退避して復元バーを表示し、未保存のままページを閉じようとした際の離脱確認を追加",
        "ノートPC 2分割画面（狭幅ウィンドウ）対応と学生時間割表強化：画面幅1024px以下での横スクロール解消・縦積みレイアウトに対応し、公式「学生時間割表」の科目色分けとクラスプロファイル直行ボタンを追加"
      ]),
      fixes: Object.freeze([
        "設定画面の3タブ再編・テーマ統合・表示トグル統一：設定を3タブ（基本／授業・入力／公式UI・管理）へ整理し、テーマの色（ダークモード）・科目色分け・カスタムカラー・背景画像を1セクションへ統合。表示・非表示トグルの表記と向きをすべて「〜を表示（ON=表示）」に統一",
        "不要機能の撤去とフラットUI一本化による軽量化：ポータル整理モード、初回セットアップ・使い方選択・初回ツアー、常時表示のメンテナンス予告バナー、提出前チェックパネル、旧時間割・成績出力ツール、ダッシュボード内の旧お知らせ・学内リンク・学習状況セクション、UI倍率ズーム、曜日別自動展開トグル、重複スクリプトや未使用スタイルを撤去しフラットUIへ一本化",
        "モジュール責務分割とDOM監視の負荷軽減：巨大スクリプトをログイン復帰・資料一括DL・公式テーマ統合へ分割し、MutationObserverの監視範囲限定とホバー差分スキップで操作時の再計算負荷を大幅に低減",
        "課題・アンケート・テストの収集・完了判定バグを修正：「回答中」アンケートの回答済み誤判定、個別回答画面や授業評価画面での未回答アンケート誤消去、過去回や別科目の回答済み履歴による今週未回答アンケートの誤消去、兄弟パネル構造での区分・学生向け判定漏れ、タイトル内語句や「一時保存／下書き」による提出済み誤判定、受付開始前課題の未提出混入、別科目の同名アンケート消失、表記揺れ重複や古い期限未定ゴースト課題の残存、回次ハイフンや点数表記の日付誤認を修正",
        "全サブ画面の背景半透明化・ダーク配色補正と公式アイコン保護：課題提出・アンケート回答に加え、テスト受験・ダイアログ・カレンダー・オートコンプリート・各種一覧テーブルの二重塗り解消とダーク視認性を横断補正し、Ajax遷移後の背景レイヤー即時復元や公式アイコン・等幅フォント時の文字化けを保護",
        "拡張機能OFF時の完全復元と誤動作防止：拡張機能をOFFにした際、追加したタブ・直行ボタン・背景レイヤー・科目カラー・属性が残らずエラーなしで元の公式画面へ戻るよう修正（古いログインタブ自動閉鎖等の動作抑止も含む）",
        "回答タイマー・自動保存・ログアウト誤検知・起案誤表示・通信の安定化：回答タイマー再開時の停止不具合や遷移後の残存チップ、下書き自動保存のダイアログ競合、シラバス検索の先頭列判定・連続展開競合、非表示公式エラーダイアログ起因のログアウト誤検知・不要通信・タイムアウト画面での起案メモ誤表示、メニュー学習・ViewState同期やバックアップ復元時の安全検証を改善"
      ])
    }),
    "2.3": Object.freeze({
      message: "k-smappyon 2.3 をお届けします！アンケート・課題・テストの収集精度向上とUI整理・設定体験の最適化を行いました。<br>ダークモードの拡張や各種不具合修正も含まれています！",
      features: Object.freeze([
        "未受験テストを公式UI「テスト」タブおよび学習ダッシュボードの両方に統合表示（科目直接遷移対応）",
        "複数ページにまたがる課題・テスト・アンケート一覧の自動巡回・統合保持に対応",
        "設定ポップアップに設定検索バーと表現の統一（ポータル整理モード・提出・回答済み）を追加",
        "自前ダークモードとMaterial Youデザインの拡充・時間割ボックス表示とボタンアイコン化",
        "更新通知トーストと設定UIオーバーレイを最新の配色・レイアウトへ統合"
      ]),
      fixes: Object.freeze([
        "「回答中」のアンケートが .signAlreadyAns により回答済み扱いされて非表示になる不具合を修正",
        "タイトル内の「提出済み」「回答済み」「確認」等の語句で通常掲示や未提出課題が誤判定される不具合を修正",
        "テスト一覧の列構成差異やテスト遷移後の科目特定漏れ・重複残存を修正",
        "課題重複統合（ポータル/プロファイル間）・期限未定の古いゴースト課題整理・提出前チェックの安定化",
        "設定画面の連動表示・文字数カウンター（テスト記述欄含む）・内部共通ヘルパーのリファクタリング"
      ])
    }),
    "2.2": Object.freeze({
      message: "k-smappyon 2.2 をお届けします！",
      features: Object.freeze([
        "拡張機能のロゴ、ヘッダー画像を自作のものに変更しました。",
        "設定画面を再整理し、全画面設定を読みやすくしました。",
		"設定ボタンを右上のボックスアイコンとして追加しました。",
        "スマートモードを実装しました。これにより操作感を損なわずに拡張機能を使用できます。",
        "ポップアップに「更新情報」セクションを追加し、いつでも更新内容を確認可能できるようになました。詳細設定からアクセスできます",
        "拡張機能の更新時にキャッシュを初期化するようになりました。",
      ]),
      fixes: Object.freeze([
        "クラスプロファイル滞在中に「移動できず次へ進みます」と表示される問題を修正",
        "アンケート走査が当日の科目で止まる不具合を修正",
        "取得途中からアンケート走査が始まる問題を修正",
        "設定の保存とロックの扱いを改善",
        "ダッシュボードとUI表示の細かい不具合を修正",
        "表記を一部変更（ホーム、自動更新など）",
		"出欠の休講回を集計から除外し欠席可能回数の推定を改善",
        "遷移ロック・実行中ガード・停滞計数保持で巡回とDLの競合を防止",
        "監視の自己反応抑止と問合せ一括化で負荷を軽減",
        "記録上限の追加と未使用監査の削除で軽量化",
		"その他課題が提出できないなどの問題を修正",
		"動作していなかった通知機能の削除"
      ])
    }),
    "2.1": Object.freeze({
      message: "k-smappyon 2.1 をお届けします！表示の精度向上が中心です。",
      features: Object.freeze([
        "掲示の既読／未読を行状態から直接判定し未読計数を改善",
        "授業TOPの公式残り件数を記録し自前バッジと突合（不一致を記録）",
        "対応済みアンケートは一覧を経由せず科目から直接回答を開く",
        "授業資料一覧に一括DLボタンを追加し資料名選択で添付資料を保存"
      ]),
      fixes: Object.freeze([
        "出欠の休講回を集計から除外し欠席可能回数の推定を改善",
        "遷移ロック・実行中ガード・停滞計数保持で巡回とDLの競合を防止",
        "監視の自己反応抑止と問合せ一括化で負荷を軽減",
        "記録上限の追加と未使用監査の削除で軽量化"
      ])
    }),
    "2.0": Object.freeze({
      message: "k-smappyon 2.0 をお届けします！クラスプロファイルの自動巡回が生まれ変わり、アンケートの確認がぐっと楽になりました。ぜひお試しください！",
      features: Object.freeze([
        "クラスプロファイルの科目を自動巡回しアンケートを確認（最初にアンケート回答を開き以降は科目のみ移動）",
        "全科目確認トグルを追加。オンで取得済みに関わらず毎回全科目を再訪",
        "学生向けアンケートを科目紐付けから除外（一覧・件数表示は維持）",
        "更新完了パネルを自動で閉じる（2秒表示）",
        "更新案内中はUI倍率の拡大を無効化し表示の揺れを防止",
        "2:00〜5:00の停止画面と操作無効画面に起案メモ欄を追加（端末保存、テキストのみ）",
        "アンケートの設問を取得し、設問ごとにメモを紐付け",
        "実ページで対応欄へ自動転記。複数欄は欄下の「起案を貼り付け」ボタン（内容確認付き）",
        "起案メモの表示画面をポップアップで切替可能（停止画面・操作無効画面）"
      ]),
      fixes: Object.freeze([
        "更新直後の無効化エラーで解析が停止する問題を修正",
        "科目リンク押下のCSP遮断・往復ループ・完了しない巡回を修正",
        "回答済み・期限切れ・学生向けを科目バッジから除外",
        "クラスプロファイルの件数バッジ表示を改善",
        "回答画面で停止中の下書き保存が働かない問題を修正",
        "回答画面を課題・回答画面として認識するよう復元判定を修正",
        "未使用の関数・公開・設定データを削除（約140行）",
        "旧版の元UI表示モードと移行処理を削除（約30行）。合計約170行・約7KBの削減",
        "重複した内部処理の集約による軽量化"
      ])
    }),
    "1.9.2": Object.freeze({
      features: Object.freeze([
        "2:00〜5:00の停止画面と操作無効画面に起案メモ欄を追加（端末保存、テキストのみ）",
        "アンケートの設問を取得し、設問ごとにメモを紐付け",
        "実ページで対応欄へ自動転記。複数欄は欄下の「起案を貼り付け」ボタン（内容確認付き）",
        "起案メモの表示画面をポップアップで切替可能（停止画面・操作無効画面）"
      ]),
      fixes: Object.freeze([
        "クラスプロファイルの件数バッジ表示を改善",
        "回答画面で停止中の下書き保存が働かない問題を修正",
        "回答画面を課題・回答画面として認識するよう復元判定を修正",
        "未使用の関数・公開・設定データを削除（約140行）",
        "旧版の元UI表示モードと移行処理を削除（約30行）。合計約170行・約7KBの削減"
      ])
    }),
    "1.9.1": Object.freeze({
      features: Object.freeze([
        "設定だけをエクスポート／インポートできる機能を追加（詳細設定→データ管理）",
        "ポップアップを「適用されるページ／追加機能の設定／詳細設定」に再整理し、表示系はページ側に集約",
        "全画面設定ではすべての項目を自動展開",
        "お知らせ内の学内リンクを非表示にできる設定を追加",
        "未提出課題と未回答アンケートを上段に横並び表示",
        "件数を見出し内に小型ボックスで表示",
        "コンパクト表示を横幅圧縮から縦方向の圧縮に変更",
        "未提出課題・未回答アンケートがある科目に目印を表示（科目名の表記ゆれに対応）",
        "未対応が無い科目は薄緑の「なし」で表示"
      ]),
      fixes: Object.freeze([
        "金曜・オンデマンドが開かない不具合と展開処理の例外を修正",
        "更新ウィザードの遷移ロック競合と中止後の残存タイマーを修正",
        "ヘッダーロゴ差し替えが右上ボタンに及ぶ不具合を修正",
        "サブポータルの非表示をホームページに限定",
        "未使用の関数・CSS・設定を削除する軽量化"
      ])
    }),
    "1.9.0": Object.freeze({
      features: Object.freeze([
        "自動ログインを既定ONに変更。更新時に自動でオンになり、以降は変更できます",
        "別タブでログインを完了した場合、残ったログイン画面のタブを自動で閉じる設定を追加",
        "ログイン画面のボタンを中央に整列",
        "自動確認の待ち時間を短縮し、10分以内に取得済みのアンケート・出欠はスキップ",
        "自動更新をボタンから開始した場合も自動で画面を遷移",
        "確認する画面（アンケート・出欠・ホーム）を個別に選択",
        "配色と角丸を元サイト（K-SMAPYⅡ）に近づけ、フラットな表示に統一",
        "未提出課題と未回答アンケートを横並びで表示し、出席注意を上位に配置",
        "未提出・未回答・出席注意を色で強調",
        "お知らせを3件までに絞り、既読にすると表示から削除",
        "科目ごとの色分けを授業カード・クラスプロファイルにも拡大（曜日・時限で濃淡を使い分け）",
        "ヘッダーロゴを拡張機能のアイコンに差し替え",
        "ポップアップを「適用されるページ／追加機能の設定／詳細設定」の3分類に再編",
        "全画面設定ではすべての項目を自動展開",
        "ヘッダーの個人情報（氏名・学籍番号・前回ログイン）を非表示にする設定を追加",
        "ポータルのインフォメーション・リンクを非表示にする設定を追加（ダッシュボード統合とは独立）",
        "クラスプロファイルの自動展開を曜日ごとに指定可能に"
      ]),
      fixes: Object.freeze([
        "非表示にしたアイコンボタンの取り残しを修正",
        "ダッシュボードが表示されない問題とログインの2回目以降の自動ログインを修正"
      ])
    }),
    "1.8.0": Object.freeze({
      features: Object.freeze([
        "シラバス検索支援を追加（結果の絞り込み、本文横断検索、カナの全角半角吸収、完了通知音）",
        "自動ログインを追加（Microsoft365ボタンへ自動で進む）",
        "ポップアップを整理（元のUI切替・学習状況・すぐに開く等を削除）",
        "UI倍率スライダーで表示サイズを調整可能に",
        "更新ウィザードの遷移を高速化"
      ]),
      fixes: Object.freeze([
        "キーボードショートカット機能を削除",
        "未使用コードの削除による軽量化"
      ])
    })
  });

  const manifest = chrome.runtime.getManifest();
  const params = new URLSearchParams(location.search);
  const $ = (id) => document.getElementById(id);

  async function openSettings() {
    try {
      await chrome.runtime.openOptionsPage();
    } catch (_error) {
      location.href = chrome.runtime.getURL("src/popup/popup.html?view=full");
    }
  }

  function renderNoteList(list, items) {
    if (!list) return;
    list.replaceChildren(...items.map((text) => {
      const item = document.createElement("li");
      const sep = String(text).indexOf("：");
      if (sep > 0 && sep <= 40) {
        item.append(makeEl("strong", "", text.slice(0, sep)), text.slice(sep));
      } else {
        item.textContent = text;
      }
      return item;
    }));
    const heading = list.previousElementSibling;
    if (heading && /^H[23]$/.test(heading.tagName)) heading.hidden = items.length === 0;
    list.hidden = items.length === 0;
  }

  // リリース文の <br> だけを改行として反映する。textContent だとタグが
  // そのまま見えるため、HTML 全体を innerHTML で解釈せずテキストと br に分解する。
  function renderReleaseMessage(element, message) {
    if (!element) return;
    const parts = String(message || "").split(/<br\s*\/?>/gi);
    element.replaceChildren(...parts.flatMap((part, index) => (
      index === 0 ? [part] : [document.createElement("br"), part]
    )));
  }

  // 拡張機能のテーマ (設定→見た目→テーマの色) をこの画面にも適用する。
  // 設定画面 (popup) と配色を揃えるため、サイト側のmodern設定に関係なく常にテーマ指定に従う。
  async function applyWelcomeTheme(settings) {
    const themeUtils = globalThis.UnipaExt?.themeUtils;
    if (!themeUtils || !document.body) return;
    let next = settings;
    let licenseRecord = null;
    const stored = await chrome.storage.local.get(next ? [LICENSE_KEY] : [SETTINGS_KEY, LICENSE_KEY]).catch(() => ({}));
    if (!next) next = stored?.[SETTINGS_KEY] || null;
    licenseRecord = stored?.[LICENSE_KEY] || null;
    const lic = globalThis.UnipaExt?.license;
    if (lic?.applyFeatureGate) {
      next = lic.applyFeatureGate(next || {}, licenseRecord, {}).settings;
    }
    const prefersDark = Boolean(window.matchMedia?.("(prefers-color-scheme: dark)")?.matches);
    themeUtils.applyThemeAttributes(document.body, next || {}, prefersDark, { popup: true });
  }

  function bindWelcomeThemeListeners() {
    // OS設定 (テーマ指定=OS設定のとき) ・他画面での設定変更に追従する
    window.matchMedia?.("(prefers-color-scheme: dark)")?.addEventListener?.("change", () => applyWelcomeTheme());
    chrome.storage?.onChanged?.addListener((changes, area) => {
      if (area === "local" && (changes[SETTINGS_KEY] || changes[LICENSE_KEY])) applyWelcomeTheme();
    });
    chrome.runtime?.onMessage?.addListener((message) => {
      if (message?.type === "UNIPA_SETTINGS_CHANGED") applyWelcomeTheme();
      return false;
    });
  }

  function makeEl(tag, className, textContent) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (textContent !== undefined) node.textContent = textContent;
    return node;
  }

  async function initializeUpdate() {
    $("openSettingsAfterUpdateButton")?.addEventListener("click", openSettings);
    $("openFeaturesAfterUpdateButton")?.addEventListener("click", () => {
      const url = chrome.runtime.getURL("src/features/features.html");
      if (chrome.tabs?.create) chrome.tabs.create({ url }).catch(() => window.open(url, "_blank", "noopener"));
      else window.open(url, "_blank", "noopener");
    });
    $("closeUpdateButton")?.addEventListener("click", () => window.close());

    if (params.get("mode") === "install") {
      document.title = "k-smappyon へようこそ";
      $("welcomeEyebrow").textContent = "インストール完了";
      $("welcomeTitle").textContent = `k-smappyon v${manifest.version}`;
      $("welcomeLead").textContent = "K-SMAPYⅡ を開くと自動で有効になります。";
      const versionLine = document.querySelector(".version-line");
      if (versionLine) versionLine.hidden = true;
      const updateHeading = $("updateHeading");
      if (updateHeading) updateHeading.textContent = "はじめに";
      const featuresHeading = $("releaseFeaturesHeading");
      if (featuresHeading) featuresHeading.textContent = "できること";
      renderReleaseMessage(
        document.querySelector(".release-message"),
        "パスワードや個人情報は保存しません。機能ごとの ON/OFF や配色は設定画面からいつでも変更できます。"
      );
      renderNoteList($("releaseFeatures"), [
        "課題・アンケート・テストをホーム上部にまとめて表示",
        "ライト・ダーク切替、カスタム配色、背景画像に対応",
        "不要な公式メニューや項目は「ONで非表示」に切替可能",
        "K-SMAPYⅡ 右上の「pyon」ボタンまたはツールバーから設定を開く"
      ]);
      renderNoteList($("releaseFixes"), []);
      const openKsmapyBtn = $("openKsmapyButton");
      if (openKsmapyBtn) {
        openKsmapyBtn.hidden = false;
        openKsmapyBtn.addEventListener("click", () => {
          const url = "https://ksmapy.kokugakuin.ac.jp/";
          if (chrome.tabs?.create) chrome.tabs.create({ url }).catch(() => window.open(url, "_blank", "noopener"));
          else window.open(url, "_blank", "noopener");
        });
      }
      const settingsBtn = $("openSettingsAfterUpdateButton");
      if (settingsBtn) settingsBtn.className = "secondary-button";
      const updateContent = $("updateContent");
      if (updateContent) updateContent.hidden = false;
      return;
    }

    $("welcomeEyebrow").textContent = "アップデート";
    // オーバーレイに埋め込むときはページ側の操作ボタンを出さない
    if (params.get("embed") === "1") {
      document.querySelector("#updateContent .final-actions")?.remove();
      document.body.classList.add("is-embedded");
      document.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          window.parent.postMessage({ type: "UNIPA_CLOSE_SETTINGS_OVERLAY" }, "*");
        }
      });
    }
    $("welcomeTitle").textContent = `k-smappyon ${manifest.version}`;
    $("welcomeLead").textContent = "主な変更点をまとめました。";
    const updateHeading = $("updateHeading");
    if (updateHeading) updateHeading.textContent = "今回の変更";
    const updateContent = $("updateContent");
    if (updateContent) updateContent.hidden = false;

    let notice = {};
    try {
      const stored = await chrome.storage.local.get(UPDATE_NOTICE_KEY);
      notice = stored?.[UPDATE_NOTICE_KEY] || {};
    } catch (_error) {
      notice = {};
    }
    const current = manifest.version;
    // 前バージョンは更新通知の記録から取る (未記録なら「以前のバージョン」)
    const previous = params.get("previous")
      || notice.previousVersion
      || (notice.version && notice.version !== current ? notice.version : "")
      || "以前のバージョン";
    const previousEl = $("previousVersion");
    if (previous === "以前のバージョン") {
      if (previousEl) previousEl.hidden = true;
      const arrowEl = previousEl?.nextElementSibling;
      if (arrowEl) arrowEl.hidden = true;
    } else if (previousEl) {
      previousEl.textContent = previous;
    }
    $("currentVersion").textContent = manifest.version;

    const notes = RELEASE_NOTES[manifest.version] || null;
    const messageEl = document.querySelector(".release-message");
    if (notes?.message) {
      renderReleaseMessage(messageEl, notes.message);
    } else if (messageEl) {
      renderReleaseMessage(messageEl, `k-smappyon ${manifest.version} に更新されました。`);
    }
    renderNoteList($("releaseFeatures"), Array.isArray(notes) ? notes : (notes?.features || []));
    renderNoteList($("releaseFixes"), Array.isArray(notes) ? [] : (notes?.fixes || ["機能改善と安定性向上を行いました。"]));
    if (!Array.isArray(notes) && !notes) {
      renderNoteList($("releaseFeatures"), ["機能改善と安定性向上を行いました。"]);
    }
    try {
      await chrome.storage.local.set({
        [UPDATE_NOTICE_KEY]: {
          ...notice,
          version: current,
          previousVersion: previous !== "以前のバージョン" ? previous : (notice.previousVersion || ""),
          dismissedAt: new Date().toISOString()
        }
      });
    } catch (_error) {}
  }

  bindWelcomeThemeListeners();
  applyWelcomeTheme();
  initializeUpdate();
})();
