(() => {
  "use strict";

  const constants = globalThis.UnipaExt?.constants || {};
  const SETTINGS_KEY = constants.storageKeys?.settings || "unipa.settings";
  const LICENSE_KEY = constants.storageKeys?.licenseState || "ksmappyon.license.state";
  const $ = (id) => document.getElementById(id);

  const FEATURE_CATALOG = Object.freeze([
    {
      category: "課題・テスト・アンケート管理",
      items: [
        {
          title: "学習ダッシュボード（Pro / 30秒プレビュー対応）",
          tier: "pro",
          location: "設定 → 基本 / ホーム上部",
          desc: "未提出課題・未回答アンケート・未受験テスト・出席注意・提出済み履歴を一画面に集約します。"
        },
        {
          title: "提出済み課題のキーワード検索",
          tier: "free",
          location: "ポータル「提出済み」タブ / ダッシュボード「提出・回答済み」",
          desc: "課題名・科目名・期限・本文・添付ファイル名から提出済み履歴を絞り込めます。"
        },
        {
          title: "ポータル上部タブ拡張・表示切替・履修授業の掲示",
          tier: "free",
          location: "ポータルホーム上部タブ / 設定 → 公式UI・管理",
          desc: "重要・期限あり・履修授業の掲示・テスト・提出済み・非表示・直行ボタンを個別に ON/OFF でき、個別非表示＋取り消しも使えます。"
        },
        {
          title: "課題検索（全科目巡回・複数ページ対応）",
          tier: "free",
          location: "ホーム「課題検索」ボタン",
          desc: "アンケート一覧と各科目の課題・テストを複数ページまで巡回し、未対応項目を収集します。"
        },
        {
          title: "テスト画面のコピペ有効化",
          tier: "free",
          location: "設定 → 授業・入力 → 下書き保存・文字数・回答タイマー",
          desc: "テスト画面の文章選択・コピー・貼り付け・右クリック制限を解除します。"
        },
        {
          title: "回答タイマー自動提出の停止（実験）",
          tier: "free",
          location: "設定 → 授業・入力 → 下書き保存・文字数・回答タイマー",
          desc: "残り時間表示を保ったまま時間切れ時の自動提出だけを停止します。"
        },
        {
          title: "下書き自動保護＆未保存離脱ガード",
          tier: "free",
          location: "設定 → 授業・入力 → 基本",
          desc: "入力中の長文を端末内へ自動保存し、復元バーとページ離脱確認を表示します。"
        },
        {
          title: "メンテナンス中の下書きメモ＆自動貼り付け",
          tier: "free",
          location: "設定 → 授業・入力 → 基本",
          desc: "深夜メンテナンス中（2:00〜5:00）や操作無効画面でも、保存済みの課題を見ながら下書きを作成できます。"
        }
      ]
    },
    {
      category: "授業・時間割・資料・シラバス",
      items: [
        {
          title: "授業ボックス表示＆科目色分け",
          tier: "free",
          location: "設定 → 授業・入力 / 基本 → テーマ配色・背景画像・色分け",
          desc: "授業カードを 1〜10 列に並べ、科目カラーやコピー補助・アイコン化ボタンを追加します。"
        },
        {
          title: "学生時間割表の色分け＆クラスプロファイル直行",
          tier: "free",
          location: "公式「学生時間割表」画面",
          desc: "各コマへ科目カラーを適用し、該当科目のクラスプロファイルへ直接移動できます。"
        },
        {
          title: "クラスプロファイル左メニュー強化＆件数バッジ",
          tier: "free",
          location: "設定 → 授業・入力 → クラスプロファイル表示",
          desc: "曜日自動展開、空曜日非表示、残り件数バッジ、文字サイズ調整（12〜22px）、カード整形を行います。"
        },
        {
          title: "授業資料の一括ダウンロード（科目名リネーム）",
          tier: "free",
          location: "設定 → 授業・入力 → 基本",
          desc: "複数ファイルを一括保存し、科目別のフォルダ／ファイル名整理と保存済み印を付けます。"
        },
        {
          title: "課題詳細コピー＆文字数カウント",
          tier: "free",
          location: "課題提出画面 / 設定 → 授業・入力",
          desc: "課題名・期限・本文・添付名をコピーでき、回答欄の文字数と制限を表示します。"
        },
        {
          title: "シラバス検索支援（絞り込み・本文横断検索・通知音）",
          tier: "free",
          location: "設定 → 授業・入力 → シラバス・出席基準",
          desc: "シラバス一覧でのキーワード絞り込みや本文横断検索を追加します。"
        }
      ]
    },
    {
      category: "見た目・テーマ・レイアウト",
      items: [
        {
          title: "ダーク／ライトモード＆フラット UI",
          tier: "free",
          location: "設定 → 基本 → テーマ配色・背景画像・色分け",
          desc: "全画面対応のダークモードとフラットデザインを適用します（Dark Reader 併用時は自動譲歩）。"
        },
        {
          title: "カスタムカラー（Pro / 30秒プレビュー対応）",
          tier: "pro",
          location: "設定 → 基本 → テーマ配色・背景画像・色分け / 公式「テーマ設定」",
          desc: "5 つのプリセットまたは 4 色ピッカーで自由に配色できます。"
        },
        {
          title: "カスタム背景画像・位置調整・自動配色（Pro / 30秒プレビュー対応）",
          tier: "pro",
          location: "設定 → 基本 → テーマ配色・背景画像・色分け / 公式「テーマ設定」",
          desc: "端末内の画像を背景に設定し、暗さ・ぼかし・不透明度・位置・自動配色を調整できます。"
        },
        {
          title: "等幅フォント・個人情報目隠し・公式表示トグル",
          tier: "free",
          location: "設定 → 基本（詳細）/ 公式UI・管理",
          desc: "等幅フォント、学籍番号／氏名の非表示、上部メニューやヘッダーボタンの表示切替に対応します。"
        },
        {
          title: "2 分割画面（狭幅ウィンドウ）対応",
          tier: "free",
          location: "全画面自動適用（幅 1024px 以下）",
          desc: "画面を 2 分割した状態でも横スクロールを抑えた縦積み表示へ調整します。"
        }
      ]
    },
    {
      category: "ナビゲーション・ログイン支援",
      items: [
        {
          title: "キーボードショートカット（g h / g p / /）",
          tier: "free",
          location: "K-SMAPYⅡ 画面全般",
          desc: "g h でホーム、g p でクラスプロファイルへ移動し、/ で検索・フィルタ欄へフォーカスします。"
        },
        {
          title: "セッション維持＆タイムアウト時の自動ログイン画面復帰",
          tier: "free",
          location: "設定 → 公式UI・管理",
          desc: "公式通知確認を利用したセッション維持や、セッション切れエラー画面からの自動ログイン画面復帰を行います。"
        },
        {
          title: "自動ログイン＆古いログインタブ自動閉鎖",
          tier: "free",
          location: "設定 → 公式UI・管理",
          desc: "ログイン画面のサインイン押下補助と、別タブでログイン完了した後の古いログインタブ整理を行えます。"
        },
        {
          title: "初回インストール時の設定ボタンハイライト＆設定内検索",
          tier: "free",
          location: "K-SMAPYⅡ 右上ヘッダー / 設定画面上部",
          desc: "初回インストール時に設定ボタンの位置をスポットライトで案内し、設定画面ではキーワード検索とUndoに対応します。"
        }
      ]
    },
    {
      category: "データ管理・バックアップ・ライセンス",
      items: [
        {
          title: "バックアップ／設定初期化",
          tier: "free",
          location: "設定 → 公式UI・管理 → データ管理",
          desc: "設定や背景画像の保存・復元、設定のみの初期化（元に戻す対応）、使用容量表示を行えます。"
        },
        {
          title: "Pro 認証＆30秒プレビュー",
          tier: "pro",
          location: "設定画面上部 / 公式UI・管理",
          desc: "カスタムカラー・背景画像・学習ダッシュボードの 30 秒プレビューと、シリアルキーによる解放に対応します。"
        }
      ]
    }
  ]);

  let selectedCategory = "all";
  let selectedTier = "all";
  let queryText = "";
  const licensingEnabled = Boolean(globalThis.UnipaExt?.license?.isLicensingEnabled?.());

  function isProCatalogItem(item) {
    return item?.tier === "pro";
  }

  function formatItemTitle(item) {
    if (licensingEnabled) return item.title;
    return String(item.title || "").replace(/（Pro\s*\/\s*30秒プレビュー対応）$/u, "");
  }

  function formatCategoryName(name) {
    if (licensingEnabled) return name;
    return name === "データ管理・バックアップ・ライセンス" ? "データ管理・バックアップ" : name;
  }

  function getVisibleGroups() {
    return FEATURE_CATALOG.map((group) => ({
      category: formatCategoryName(group.category),
      rawCategory: group.category,
      items: licensingEnabled
        ? group.items
        : group.items.filter((item) => !String(item.title || "").includes("Pro 認証"))
    })).filter((group) => group.items.length > 0);
  }

  function syncLicensingUiCopy() {
    if (licensingEnabled) return;
    const tierFilter = $("featuresTierFilter");
    if (tierFilter) tierFilter.hidden = true;
    const lead = $("featuresLead");
    if (lead) lead.textContent = "K-SMAPYⅡ で使える全機能と設定場所を一覧で確認できます。";
    const search = $("featuresSearchInput");
    if (search) search.placeholder = "機能を検索（例: コピペ、提出済み、背景、時間割）";
  }

  function makeEl(tag, className, textContent) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (textContent !== undefined) node.textContent = textContent;
    return node;
  }

  async function applyTheme() {
    const themeUtils = globalThis.UnipaExt?.themeUtils;
    if (!themeUtils || !document.body) return;
    const bag = await chrome.storage?.local?.get?.([SETTINGS_KEY, LICENSE_KEY]).catch(() => ({})) || {};
    let settings = bag[SETTINGS_KEY] || null;
    const lic = globalThis.UnipaExt?.license;
    if (lic?.applyFeatureGate) {
      settings = lic.applyFeatureGate(settings || {}, bag[LICENSE_KEY] || null, {}).settings;
    }
    const prefersDark = Boolean(window.matchMedia?.("(prefers-color-scheme: dark)")?.matches);
    themeUtils.applyThemeAttributes(document.body, settings || {}, prefersDark, { popup: true });
  }

  function renderCategoryChips() {
    const host = $("featuresCategoryFilter");
    if (!host) return;
    const groups = getVisibleGroups();
    const allChip = makeEl("button", `features-chip${selectedCategory === "all" ? " is-active" : ""}`, "全カテゴリー");
    allChip.type = "button";
    allChip.dataset.category = "all";
    allChip.setAttribute("aria-pressed", String(selectedCategory === "all"));
    const chips = [allChip];
    groups.forEach((cat) => {
      const btn = makeEl("button", `features-chip${selectedCategory === cat.category ? " is-active" : ""}`, cat.category);
      btn.type = "button";
      btn.dataset.category = cat.category;
      btn.setAttribute("aria-pressed", String(selectedCategory === cat.category));
      chips.push(btn);
    });
    host.replaceChildren(...chips);
    host.querySelectorAll(".features-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        selectedCategory = chip.dataset.category || "all";
        host.querySelectorAll(".features-chip").forEach((c) => {
          const active = (c.dataset.category || "all") === selectedCategory;
          c.classList.toggle("is-active", active);
          c.setAttribute("aria-pressed", String(active));
        });
        renderCatalog();
      });
    });
  }

  function renderCatalog() {
    const catalog = $("featuresCatalog");
    const countEl = $("featuresCount");
    if (!catalog) return;
    const normQuery = String(queryText || "").normalize("NFKC").replace(/[\s　]+/g, " ").trim().toLowerCase();
    const terms = normQuery ? normQuery.split(" ").filter(Boolean) : [];

    let totalMatched = 0;
    const sections = [];

    getVisibleGroups().forEach((group) => {
      if (selectedCategory !== "all" && group.category !== selectedCategory) return;
      const matchedItems = group.items.filter((item) => {
        if (licensingEnabled && selectedTier !== "all" && item.tier !== selectedTier) return false;
        if (!terms.length) return true;
        const displayTitle = formatItemTitle(item);
        const tierTerms = licensingEnabled ? (isProCatalogItem(item) ? "pro 有料 プレミア プレビュー" : "無料 free") : "";
        const hay = `${group.category} ${displayTitle} ${item.desc} ${item.location} ${tierTerms}`
          .normalize("NFKC")
          .toLowerCase();
        return terms.every((t) => hay.includes(t));
      });
      if (!matchedItems.length) return;
      totalMatched += matchedItems.length;

      const sec = makeEl("section", "welcome-card features-category");
      const head = makeEl("div", "features-category__head");
      head.append(makeEl("h2", "", group.category), makeEl("span", "features-category__count", `${matchedItems.length}件`));
      const grid = makeEl("div", "features-grid");
      matchedItems.forEach((item) => {
        const card = makeEl("article", "feature-card");
        const top = makeEl("div", "feature-card__top");
        const title = makeEl("h3", "feature-card__title", formatItemTitle(item));
        if (licensingEnabled) {
          const badge = makeEl("span", `feature-badge${item.tier === "pro" ? " is-pro" : ""}`, item.tier === "pro" ? "Pro" : "無料");
          top.append(title, badge);
        } else {
          top.append(title);
        }
        card.append(
          top,
          makeEl("p", "feature-card__desc", item.desc),
          makeEl("p", "feature-card__meta", `設定場所: ${item.location}`)
        );
        grid.append(card);
      });
      sec.append(head, grid);
      sections.push(sec);
    });

    if (countEl) countEl.textContent = `${totalMatched}件`;
    if (!sections.length) {
      const empty = makeEl("section", "welcome-card features-empty");
      empty.append(makeEl("p", "", "条件に一致する機能が見つかりませんでした。検索語やフィルターを変更してください。"));
      catalog.replaceChildren(empty);
      return;
    }
    catalog.replaceChildren(...sections);
  }

  $("featuresSearchInput")?.addEventListener("input", (event) => {
    queryText = event.target.value;
    renderCatalog();
  });

  $("featuresTierFilter")?.querySelectorAll("[data-tier]")?.forEach((btn) => {
    btn.addEventListener("click", () => {
      selectedTier = btn.dataset.tier || "all";
      $("featuresTierFilter")?.querySelectorAll("[data-tier]")?.forEach((other) => {
        const active = (other.dataset.tier || "all") === selectedTier;
        other.classList.toggle("is-active", active);
        other.setAttribute("aria-pressed", String(active));
      });
      renderCatalog();
    });
  });

  $("openSettingsFromFeaturesButton")?.addEventListener("click", () => {
    chrome.runtime?.openOptionsPage?.().catch?.(() => {
      location.href = chrome.runtime.getURL("src/popup/popup.html?view=full");
    });
  });
  $("openUpdateNotesFromFeaturesButton")?.addEventListener("click", () => {
    const url = chrome.runtime.getURL("src/welcome/welcome.html?mode=update");
    if (chrome.tabs?.create) chrome.tabs.create({ url }).catch(() => window.open(url, "_blank", "noopener"));
    else window.open(url, "_blank", "noopener");
  });
  $("closeFeaturesButton")?.addEventListener("click", () => window.close());

  window.matchMedia?.("(prefers-color-scheme: dark)")?.addEventListener?.("change", applyTheme);
  chrome.storage?.onChanged?.addListener?.((changes, area) => {
    if (area === "local" && (changes[SETTINGS_KEY] || changes[LICENSE_KEY])) applyTheme();
  });
  chrome.runtime?.onMessage?.addListener?.((message) => {
    if (message?.type === "UNIPA_SETTINGS_CHANGED") applyTheme();
    return false;
  });

  syncLicensingUiCopy();
  applyTheme();
  renderCategoryChips();
  renderCatalog();
})();
