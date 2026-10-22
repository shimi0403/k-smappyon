(() => {
  "use strict";

  const UPDATE_NOTICE_KEY = "ksmappyon.update.notice";
  const SETTINGS_KEY = "unipa.settings";
  const RELEASE_NOTES = Object.freeze({
    "2.3": Object.freeze({
      message: "k-smappyon 2.3 をお届けします！設定画面のON/OFFと固定の不具合を直し、スマートモードを独立させました。",
      features: Object.freeze([
        "スマートモードと「設定の固定」を独立した設定に分割しました（スマートモードON時は学習ダッシュボードとサブポータルの削除がOFFになります）",
        "「重要タブに課題・アンケートを統合」トグルを追加しました。公式の重要タブへ未提出課題と未回答アンケートを追記します",
        "自前のダークモードを追加しました（設定画面の「テーマの色」でOS設定・ライト・ダークを切替）",
        "更新トーストを右下に表示し、更新履歴（リリースノート）画面へ飛べるようにしました",
        "更新履歴画面と設定画面を Material You 仕様に整えました",
        "設定画面のヘッダーに自作のロゴ画像と右上の操作ボタンを配置しました"
      ]),
      fixes: Object.freeze([
        "設定画面のON/OFFが反映されない・変更できない不具合を修正",
        "スマートモードON時に設定が変更できない問題を修正",
        "設定の固定でONに固定されたまま変更できない項目を修正",
        "重要タブに課題・アンケートを統合すると重要タブが消える不具合を修正",
        "自動更新時にセッション切れでログイン画面へ遷移する問題を修正",
        "ダークモードで青が薄すぎた配色と、スケジュールやインフォメーションの地色が淡い青の不具合を修正",
        "更新時のHTML（更新履歴画面）が Material You になっていなかったのを修正",
        "ホーム画面の日付の影を削除",
        "使用していない公開API・重複ヘルパー・UIのない設定キーを削除"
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
    await chrome.runtime.openOptionsPage();
  }

  function renderNoteList(list, items) {
    if (!list) return;
    list.replaceChildren(...items.map((text) => {
      const item = document.createElement("li");
      item.textContent = text;
      return item;
    }));
    const heading = list.previousElementSibling;
    if (heading && /^H[23]$/.test(heading.tagName)) heading.hidden = items.length === 0;
    list.hidden = items.length === 0;
  }

  // 拡張機能のテーマ (設定→見た目→テーマの色) をこの画面にも適用する。
  // 設定画面 (popup) と配色を揃えるため、サイト側のmodern設定に関係なく常にテーマ指定に従う。
  async function applyWelcomeTheme(settings) {
    const themeUtils = globalThis.UnipaExt?.themeUtils;
    if (!themeUtils || !document.body) return;
    let next = settings;
    if (!next) {
      const stored = await chrome.storage.local.get(SETTINGS_KEY).catch(() => ({}));
      next = stored?.[SETTINGS_KEY] || null;
    }
    const prefersDark = Boolean(window.matchMedia?.("(prefers-color-scheme: dark)")?.matches);
    themeUtils.applyThemeAttributes(document.body, { ...(next || {}), modernUiEnabled: true }, prefersDark);
  }

  function bindWelcomeThemeListeners() {
    // OS設定 (テーマ指定=OS設定のとき) ・他画面での設定変更に追従する
    window.matchMedia?.("(prefers-color-scheme: dark)")?.addEventListener?.("change", () => applyWelcomeTheme());
    chrome.storage?.onChanged?.addListener((changes, area) => {
      if (area === "local" && changes[SETTINGS_KEY]) applyWelcomeTheme();
    });
    chrome.runtime?.onMessage?.addListener((message) => {
      if (message?.type === "UNIPA_SETTINGS_CHANGED") applyWelcomeTheme();
      return false;
    });
  }

  async function initializeUpdate() {
    $("welcomeEyebrow").textContent = "アップデート";
    // オーバーレイに埋め込むときはページ側の操作ボタンを出さない
    if (params.get("embed") === "1") {
      document.querySelector(".final-actions")?.remove();
      document.body.classList.add("is-embedded");
    }
    $("welcomeTitle").textContent = `k-smappyon ${manifest.version}`;
    $("welcomeLead").textContent = "更新が完了しました。新しくなった内容をご確認ください。";
    $("updateContent").hidden = false;
    const stored = await chrome.storage.local.get(UPDATE_NOTICE_KEY);
    const notice = stored[UPDATE_NOTICE_KEY] || {};
    const current = manifest.version;
    // 前バージョンは更新通知の記録から取る (未記録なら「以前のバージョン」)
    const previous = params.get("previous")
      || notice.previousVersion
      || (notice.version && notice.version !== current ? notice.version : "")
      || "以前のバージョン";
    $("previousVersion").textContent = previous;
    $("currentVersion").textContent = manifest.version;
    const notes = RELEASE_NOTES[manifest.version];
    if (notes?.message) {
      const messageEl = document.querySelector(".release-message");
      if (messageEl) messageEl.textContent = notes.message;
    }
    renderNoteList($("releaseFeatures"), Array.isArray(notes) ? notes : (notes?.features || []));
    renderNoteList($("releaseFixes"), Array.isArray(notes) ? [] : (notes?.fixes || ["機能改善と安定性向上を行いました。"]));
    if (!Array.isArray(notes) && !notes) {
      renderNoteList($("releaseFeatures"), ["機能改善と安定性向上を行いました。"]);
    }
    await chrome.storage.local.remove(UPDATE_NOTICE_KEY);
    $("openSettingsAfterUpdateButton")?.addEventListener("click", openSettings);
    $("closeUpdateButton")?.addEventListener("click", () => window.close());
  }

  bindWelcomeThemeListeners();
  applyWelcomeTheme();
  initializeUpdate();
})();
