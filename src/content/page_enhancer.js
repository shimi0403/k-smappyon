(function () {
  "use strict";

  const namespace = globalThis.UnipaExt || {};
  const HIDDEN_CLASS = "unipa-user-hidden";
  const TOP_MENU_RULES = [
    { setting: "showTopMenuCommon", label: "共通" },
    { setting: "showTopMenuAcademic", label: "教務" },
    { setting: "showTopMenuRegistration", label: "履修関連" },
    { setting: "showTopMenuAttendance", label: "成績・出欠" },
    { setting: "showTopMenuCareer", label: "就職" }
  ];
  const FEATURE_RULES = [
    { setting: "showProjectButton", labels: ["プロジェクト"] },
    { setting: "showCourseLearningButton", labels: ["コース学習"] },
    { setting: "showLearningStatusButton", labels: ["学習状況"] },
    { setting: "showCourseEvaluationAnswerButton", labels: ["授業評価回答"] },
    { setting: "showCourseEvaluationResultsButton", labels: ["授業評価結果照会", "授業評価結果紹介"] },
    { setting: "showClickerButton", labels: ["クリッカー"] },
    { setting: "showSyllabusButton", labels: ["シラバス照会"] },
    { setting: "showClassProfileButton", labels: ["クラスプロファイル"] },
    { setting: "showTestButton", labels: ["テスト"] },
    { setting: "showQuestionnaireButton", labels: ["アンケート回答", "アンケート"] },
    { setting: "showQuestionAnswerButton", labels: ["授業Ｑ＆Ａ登録", "授業Q&A登録", "授業質問登録"] },
    { setting: "showAssignmentButton", labels: ["課題提出", "課題"] },
    { setting: "showMaterialsButton", labels: ["授業資料"] }
  ];

  let observer = null;
  let timer = null;
  let maintenanceTimer = null;
  let currentSettings = null;
  let listenersInstalled = false;
  let applying = false;

  function normalize(value) {
    return String(value || "").replace(/[\s　]+/g, " ").trim();
  }

  function pageDescriptor() {
    return normalize([
      document.documentElement.dataset.unipaFunctionHeaderText,
      document.querySelector(".ui-breadcrumb, [id*='breadCrumb']")?.textContent,
      document.querySelector("#funcContent h1, #funcContent h2, #funcContent .ui-panel-title")?.textContent,
      document.title
    ].filter(Boolean).join(" "));
  }

  function controlText(element) {
    const nested = element?.querySelector?.(".ui-button-text, .ui-menuitem-text")?.textContent;
    const imgAlt = element?.tagName === "IMG"
      ? (element.getAttribute("alt") || "")
      : Array.from(element?.querySelectorAll?.("img") || []).map((img) => img.getAttribute("alt") || "").join(" ");
    return normalize(
      nested ||
      element?.value || element?.innerText || element?.textContent || element?.title || element?.alt ||
      element?.getAttribute?.("aria-label") || imgAlt
    );
  }

  function controlsByLabels(labels) {
    const targetLabels = labels.map(normalize);
    const selector = [
      "#funcHeader button", "#funcHeader a", "#menu a", "#menu button",
      "#funcContent button", "#funcContent a", "#funcContent input[type='button']", "#funcContent input[type='submit']", "#funcContent input[type='image']",
      "#portalCont button", "#portalCont a", "#funcLeftContent button", "#funcLeftContent a",
      ".funcBtnArea button", ".funcBtnArea a", ".funcBtnArea input[type='button']", ".funcBtnArea input[type='submit']", ".funcBtnArea input[type='image']",
      ".lessonBtnArea button", ".lessonBtnArea a", "[role='button'].ui-button",
      "#funcContent img, .funcBtnArea img, .lessonBtnArea img, #funcLeftContent img"
    ].join(",");
    return Array.from(new Set(document.querySelectorAll(selector))).filter((element) => {
      if (element.closest?.("[data-unipa-extension='true'], #custom-unipa-questionnaire-panel")) return false;
      const text = controlText(element);
      return targetLabels.some((label) => text === label || text.startsWith(label));
    });
  }

  function visibilityTarget(control) {
    const actionable = control?.matches?.("img") ? (control.closest("a, button") || control) : control;
    if (!actionable) return control;
    if (actionable.matches("#menu a, #menu button")) return actionable.closest("li") || actionable;
    const item = actionable.closest("li");
    if (item) {
      const siblings = Array.from(item.querySelectorAll("a, button, input[type='button'], input[type='submit'], input[type='image']"))
        .filter((element) => !element.closest("[data-unipa-extension='true']"));
      if (siblings.length <= 1) return item;
    }
    return actionable;
  }

  function classProfileControlsByLabels(labels) {
    if (isClassProfilePage()) return controlsByLabels(labels);
    return controlsByLabels(labels).filter((control) => Boolean(control.closest(
      "#funcHeader, #funcLeftContent, .funcBtnArea, .lessonBtnArea, .cpTopArea, .jugyoListArea"
    )));
  }

  function setHidden(element, hidden, reason) {
    if (!element) return;
    element.classList.toggle(HIDDEN_CLASS, hidden);
    if (hidden) element.dataset.unipaHiddenReason = reason || "setting";
    else delete element.dataset.unipaHiddenReason;
  }

  function applyLegacyDialogMarkerVisibility(settings) {
    const visible = settings.showLegacyDialogMarkers === true;
    document.querySelectorAll(".warningMessageDlgOpen, .errorMessageDlgOpen, .infoMessageDlgOpen")
      .forEach((element) => setHidden(element, !visible, "legacy-dialog-marker"));
  }

  function applyProcessingTextVisibility(settings) {
    const visible = settings.showProcessingText === true;
    document.querySelectorAll("#asyncNoticeIconArea p, .asyncNoticeIcon p").forEach((element) => {
      if (normalize(element.textContent) === "処理中") setHidden(element, !visible, "processing-text");
    });
  }

  function captureFunctionHeader() {
    const header = document.getElementById("funcHeader");
    if (!header) return;
    const value = normalize(header.textContent);
    if (value) document.documentElement.dataset.unipaFunctionHeaderText = value;
  }

  function headerActionControls(header) {
    if (!header) return [];
    return Array.from(header.querySelectorAll(
      "button, a, input[type='button'], input[type='submit'], [role='button'].ui-button"
    )).filter((control) => {
      if (control.closest?.("[data-unipa-extension='true']")) return false;
      return Boolean(controlText(control));
    });
  }

  function applyFunctionHeaderVisibility() {
    const header = document.getElementById("funcHeader");
    if (!header) return;
    const controls = headerActionControls(header);

    if (controls.length) {
      setHidden(header, false, "function-header");
      document.documentElement.classList.remove("unipa-function-header-hidden");
      return;
    }

    setHidden(header, true, "function-header");
    document.documentElement.classList.add("unipa-function-header-hidden");
  }


  function removeInvalidCharacterLimitDisplay() {
    if ((namespace.pageContext?.detectPageType?.() || document.documentElement.dataset.unipaPage) !== "assignment") return;

    document.querySelectorAll("#funcContent label, #funcContent span, #funcContent div, #funcContent p").forEach((element) => {
      if (element.closest?.("[data-unipa-extension='true']")) return;
      const value = normalize(element.textContent);
      if (!value || value.length > 80) return;
      if (/^0\s*(?:字|文字)以上\s*0\s*(?:字|文字)以下$/u.test(value) ||
          /^0\s*(?:字|文字)以上\s*2147483647\s*(?:字|文字)以下$/u.test(value)) {
        element.remove();
      }
    });

    document.querySelectorAll("textarea[maxlength='2147483647'], input[maxlength='2147483647']")
      .forEach((field) => field.removeAttribute("maxlength"));
  }

  function loginInfoHost(login) {
    let host = login.querySelector(":scope > .infoMain") || login.querySelector(".infoMain");
    if (host) return host;
    const loginMain = login.querySelector(":scope > .loginMain") || login.querySelector(".loginMain");
    host = document.createElement("aside");
    host.className = "infoMain unipa-login-info-host";
    host.dataset.unipaExtension = "true";
    if (loginMain) login.insertBefore(host, loginMain);
    else login.prepend(host);
    return host;
  }

  function markOriginalLoginInformation(host) {
    Array.from(host.children).forEach((child) => {
      if (child.dataset.unipaExtension === "true") return;
      child.dataset.unipaLoginOriginal = "true";
    });
  }

  function setOriginalLoginInformationVisible(host, visible) {
    host.querySelectorAll(":scope > [data-unipa-login-original='true']")
      .forEach((element) => setHidden(element, !visible, "login-original-info"));
  }

  function getMaintenanceState() {
    const { hour, minute } = namespace.utils.getJstParts();
    if (hour >= 2 && hour < 5) return { mode: "in", hour, minute };
    if (hour === 1) return { mode: "pre", hour, minute, remainingMinutes: 120 - (hour * 60 + minute) };
    return { mode: "none", hour, minute };
  }

  function ensureMaintenanceBanner() {
    const state = getMaintenanceState();
    let banner = document.getElementById("unipa-maintenance-banner");
    if (state.mode === "none") {
      banner?.remove();
      return;
    }
    if (!banner) {
      banner = document.createElement("div");
      banner.id = "unipa-maintenance-banner";
      banner.dataset.unipaExtension = "true";
      banner.setAttribute("role", "alert");
      document.body?.prepend(banner);
    }
    const nextText = state.mode === "in"
      ? "定期メンテナンス中(2:00〜5:00)のため操作を控えてください。自動保存・セッション維持を一時停止しています。"
      : `まもなく定期メンテナンス(2:00〜5:00)です。履修登録・提出は早めに完了してください(残り約${state.remainingMinutes}分)。`;
    if (banner.dataset.mode !== state.mode) banner.dataset.mode = state.mode;
    if (banner.textContent !== nextText) banner.textContent = nextText;
  }

  function getGuestLoginParam() {
    return new URLSearchParams(location.search).get("guestlogin");
  }

  function findAuthLinks() {
    const anchors = Array.from(document.querySelectorAll("a[href*='ShibbolethAuthServlet']"));
    let pc = null;
    let mobile = null;
    anchors.forEach((anchor) => {
      const href = anchor.href || anchor.getAttribute("href") || "";
      if (!href) return;
      if (/MobileShibbolethAuthServlet/i.test(href)) {
        if (!mobile) mobile = { href: anchor.href };
      } else if (!pc) {
        pc = { href: anchor.href };
      }
    });
    const manualAnchor = document.querySelector("a[href*='Microsoft365'][href$='.pdf'], a[href*='ログインマニュアル']");
    const manual = manualAnchor ? { href: manualAnchor.href } : null;
    return { pc, mobile, manual };
  }

  const AUTO_LOGIN_DELAY_MS = 250;
  const AUTO_LOGIN_RETRY_MS = 3000;
  let autoLoginTimer = null;
  let ssoObserver = null;
  // 同一ログイン画面での二重発火だけを防ぐ。タブをまたいだ永続化はしない
  // （sessionStorageに残すとログアウト後の2回目ログインが抑止される）。
  let autoLoginFired = false;
  try {
    sessionStorage.removeItem("unipa.auto-login.tab-clicked");
  } catch (_error) { /* ignore */ }

  function hasAutoLoginClicked() {
    return autoLoginFired === true;
  }

  function markAutoLoginClicked() {
    autoLoginFired = true;
  }

  function hasLoginError() {
    const text = [document.getElementById("infoForm"), document.getElementById("errForm")]
      .map((form) => form?.textContent || "")
      .join(" ")
      .replace(/[\s　]+/g, " ")
      .trim();
    return /エラー|失敗|誤り|ロック|正しくありません|一致しません/.test(text);
  }

  function maybeAutoLoginClick(settings, pc) {
    const debug = (reason, extra) => namespace.utils.debugLog?.("login", `自動ログイン${reason}`, extra);
    if (!pc) {
      debug("待機", { reason: "SSOリンク未検出" });
      retryWhenSsoAppears(settings);
      return;
    }
    if (settings?.autoLoginClickEnabled !== true) {
      debug("待機", { reason: "設定OFF" });
      return;
    }
    if (getGuestLoginParam()) {
      debug("待機", { reason: "ゲストモード" });
      return;
    }
    if (hasAutoLoginClicked()) {
      debug("待機", { reason: "実行済みフラグあり" });
      return;
    }
    if (hasLoginError()) {
      debug("待機", { reason: "ログインエラー検出" });
      return;
    }
    markAutoLoginClicked();
    debug("実行", { href: String(pc.href || "").slice(0, 80) });
    showAutoLoginBanner();
    clearTimeout(autoLoginTimer);
    autoLoginTimer = setTimeout(() => {
      document.getElementById("unipa-auto-login-banner")?.remove();
      try {
        location.replace(pc.href);
      } catch (_error) {
        location.assign(pc.href);
      }
    }, AUTO_LOGIN_DELAY_MS);
  }

  function retryWhenSsoAppears(settings) {
    if (ssoObserver || hasAutoLoginClicked()) return;
    if (settings?.autoLoginClickEnabled !== true || getGuestLoginParam()) return;
    const startedAt = Date.now();
    ssoObserver = new MutationObserver(() => {
      const links = findAuthLinks();
      if (links.pc || links.mobile) {
        ssoObserver?.disconnect();
        ssoObserver = null;
        maybeAutoLoginClick(settings, links.pc);
      } else if (Date.now() - startedAt > AUTO_LOGIN_RETRY_MS) {
        ssoObserver?.disconnect();
        ssoObserver = null;
      }
    });
    ssoObserver.observe(document.documentElement, { childList: true, subtree: true });
    setTimeout(() => {
      ssoObserver?.disconnect();
      ssoObserver = null;
    }, AUTO_LOGIN_RETRY_MS + 500);
  }

  function showAutoLoginBanner() {
    if (document.getElementById("unipa-auto-login-banner")) return;
    const banner = document.createElement("div");
    banner.id = "unipa-auto-login-banner";
    banner.dataset.unipaExtension = "true";
    banner.setAttribute("role", "status");
    const text = document.createElement("span");
    text.textContent = "自動ログイン中…";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "unipa-auto-login-cancel";
    cancel.textContent = "キャンセル";
    cancel.addEventListener("click", () => {
      clearTimeout(autoLoginTimer);
      banner.remove();
      namespace.utils.debugLog?.("login", "自動ログイン中止", { reason: "ユーザー操作" });
    });
    banner.append(text, cancel);
    document.body?.prepend(banner);
  }

  function ensureLoginMigrationPanel(settings) {
    const loginMain = document.querySelector("#login .loginMain, #loginForm .loginMain");
    if (!loginMain) return;
    const { pc, mobile, manual } = findAuthLinks();
    namespace.utils.debugLog?.("login", "SSOリンク検出", { pc: Boolean(pc), mobile: Boolean(mobile), manual: Boolean(manual) });
    if (!pc && !mobile) {
      document.getElementById("unipa-login-migration")?.remove();
      document.getElementById("unipa-legacy-login-notice")?.remove();
      return;
    }

    let panel = document.getElementById("unipa-login-migration");
    if (!panel) {
      panel = document.createElement("section");
      panel.id = "unipa-login-migration";
      panel.dataset.unipaExtension = "true";
      panel.setAttribute("aria-label", "Microsoft365ログイン案内");
      const form = loginMain.querySelector(".loginForm");
      if (form) loginMain.insertBefore(panel, form);
      else loginMain.prepend(panel);
    }

    const guest = getGuestLoginParam();
    const buttons = [];
    if (pc) buttons.push(`<a class="unipa-login-migration__button is-primary" href="${pc.href.replace(/"/g, "&quot;")}" target="_blank" rel="noopener noreferrer">K-SMAPYⅡにログイン<span>PC版・Microsoft365認証</span></a>`);
    if (mobile) buttons.push(`<a class="unipa-login-migration__button" href="${mobile.href.replace(/"/g, "&quot;")}" target="_blank" rel="noopener noreferrer">スマホ版でログイン<span>原則学生のみ</span></a>`);
    const manualHtml = manual
      ? `<a class="unipa-login-migration__manual" href="${manual.href.replace(/"/g, "&quot;")}" target="_blank" rel="noopener noreferrer">ログインマニュアル(PDF)</a>`
      : "";
    const guestHtml = guest
      ? `<p class="unipa-login-migration__guest" role="note">シラバス閲覧モード(ゲスト: ${guest.replace(/</g, "&lt;")})では一部機能が制限されます。</p>`
      : "";
    panel.innerHTML = `
      <div class="unipa-login-migration__buttons">${buttons.join("")}</div>
      ${manualHtml}${guestHtml}`;

    const loginForm = loginMain.querySelector(".loginForm");
    if (loginForm && !document.getElementById("unipa-legacy-login-notice")) {
      const notice = document.createElement("p");
      notice.id = "unipa-legacy-login-notice";
      notice.dataset.unipaExtension = "true";
      notice.setAttribute("role", "note");
      notice.textContent = "下のID・パスワード欄は従来方式のため、8/24以降は利用できません。上のMicrosoft365ボタンからログインしてください(ゲスト・若木育成会の仮パスワード発行を除く)。";
      loginForm.prepend(notice);
    }
    if (guest) document.documentElement.dataset.unipaGuest = guest;
    else delete document.documentElement.dataset.unipaGuest;
    maybeAutoLoginClick(settings, pc);
  }

  function simplifyLoginPage(settings) {
    const route = namespace.pageContext?.detectPageType?.() || document.documentElement.dataset.unipaPage;
    if (route !== "login") {
      document.getElementById("unipa-login-migration")?.remove();
      document.getElementById("unipa-legacy-login-notice")?.remove();
      document.documentElement.classList.remove("unipa-login-centered");
      return;
    }

    const login = document.getElementById("login") || document.querySelector("#mainWrapBottom, main");
    if (!login) return;
    const host = loginInfoHost(login);
    markOriginalLoginInformation(host);

    setOriginalLoginInformationVisible(host, true);
    ensureLoginMigrationPanel(settings);
    applyLoginVisibility(settings);
  }

  function applyLoginVisibility(settings) {
    const login = document.getElementById("login");
    if (!login) return;
    login.querySelectorAll(".universityLogo, .loginLogoArea").forEach((el) => {
      setHidden(el, true, "login-logo");
    });
    login.querySelectorAll(".information img").forEach((el) => {
      setHidden(el, true, "login-image");
    });
    if (settings.showLoginInformation === false) {
      login.querySelectorAll(".information").forEach((el) => {
        setHidden(el, true, "login-information");
      });
    } else {
      login.querySelectorAll(".information[data-unipa-hidden-reason='login-information']").forEach((el) => {
        setHidden(el, false, "login-information");
      });
    }
    const legacyVisible = settings.showLegacyLoginForm !== false;
    login.querySelectorAll(".loginMain .loginForm").forEach((el) => {
      setHidden(el, !legacyVisible, "legacy-login-form");
    });
    document.documentElement.classList.toggle("unipa-login-centered", settings.showLoginInformation === false);
  }

  function applyDeadlineTabVisibility(settings) {
    const visible = settings.showLegacyDeadlinePanel === true;
    document.querySelectorAll("#portalSupport .ui-tabs-nav a").forEach((anchor) => {
      if (normalize(anchor.textContent) !== "期限あり") return;
      const tab = anchor.closest("li");
      setHidden(tab, !visible, "deadline-panel");
      let target = null;
      try {
        const hash = new URL(anchor.href, location.href).hash;
        if (hash) target = document.getElementById(decodeURIComponent(hash.slice(1)));
      } catch (_error) {
        // Ignore malformed tab hrefs.
      }
      setHidden(target, !visible, "deadline-panel");
    });

    document.querySelectorAll("#portalSupport > .ui-tabs > div").forEach((element) => {
      if (/期限間近のタスク|期限あり/.test(normalize(element.textContent)) && !element.classList.contains("ui-tabs-panels")) {
        setHidden(element, !visible, "deadline-panel-heading");
      }
    });
  }

  function applyTopMenuVisibility(settings) {
    const menuContainer = document.getElementById("mainMenu");
    const containerVisible = settings.showTopMenuContainer !== false;
    setHidden(menuContainer, !containerVisible, "top-menu-container");
    document.documentElement.classList.toggle("unipa-top-menu-hidden", !containerVisible);
    if (!containerVisible) return;

    const items = Array.from(document.querySelectorAll("#menu .ui-menubar > .ui-menu-list > li"));
    items.forEach((item) => {
      const label = normalize(item.querySelector(":scope > a .ui-menuitem-text")?.textContent);
      const rule = TOP_MENU_RULES.find((candidate) => candidate.label === label);
      if (!rule) return;
      setHidden(item, settings[rule.setting] === false, rule.setting);
    });
  }

  function applyHeaderActionVisibility(settings) {
    const visible = settings.showHeaderActionButtons !== false;
    document.querySelectorAll("#headerForm > header > nav, #headerForm > header .headerBtn")
      .forEach((element) => setHidden(element, !visible, "header-actions"));
    document.documentElement.classList.toggle("unipa-header-actions-hidden", !visible);
  }

  // ヘッダーの個人情報（氏名・学籍番号・前回ログイン）を隠す。
  // CSSの :contains は使えないため、テキスト判定はJS側で行う。
  function applyHeaderPersonalInfoVisibility(settings) {
    const hide = settings.hideHeaderPersonalInfo === true;
    const blocks = document.querySelectorAll("#headerForm .loginInfo");
    blocks.forEach((element) => setHidden(element, hide, "header-personal-info"));
    // .loginInfo が無い構成用の保険（前回ログインのラベルを含む要素）
    if (blocks.length) return;
    document.querySelectorAll("#headerForm label").forEach((label) => {
      if (!/前回ログイン/.test(normalize(label.textContent))) return;
      const host = label.closest("p, li, div") || label;
      setHidden(host, hide, "header-personal-info");
    });
  }

  // サブポータル（インフォメーション・リンク）を隠す。ホームページでのみ適用し、
  // 他のページでは以前隠した分を戻す。
  // 重要情報のダッシュボード統合とは独立した設定で、統合ON時も強制的に隠す。
  function applyPortalSubVisibility(settings) {
    const route = namespace.pageContext?.detectPageType?.() || document.documentElement.dataset.unipaPage || "";
    if (route !== "portal") {
      restorePreviouslyHiddenSearch("portal-sub");
      return;
    }
    const consolidate = settings.portalConsolidationEnabled !== false && settings.dashboardEnabled !== false;
    const hide = consolidate || settings.hidePortalSubEnabled === true;
    document.querySelectorAll(".portalSub")
      .forEach((element) => setHidden(element, hide, "portal-sub"));
  }

  function isAssignmentContext() {
    const route = namespace.pageContext?.detectPageType?.();
    if (route === "assignment") return true;
    return /課題/.test(pageDescriptor());
  }

  function restorePreviouslyHiddenSearch(reason) {
    document.querySelectorAll(`[data-unipa-hidden-reason="${reason}"]`).forEach((element) => setHidden(element, false, reason));
  }

  function looksLikeSearchPanel(element) {
    if (!element || element.id === "funcContent" || element.id === "funcLeftContent") return false;
    const value = normalize(element.textContent);
    const hasSearchWord = /検索|絞り込み|条件|対象年度|対象学期|授業選択/.test(value);
    const hasControl = Boolean(element.querySelector("input:not([type='hidden']), select, .ui-selectonemenu, .ui-calendar, button, .ui-button"));
    const hasLargeResult = element.querySelectorAll("table tbody tr, .ui-datalist-item, .ui-datatable-data > tr").length >= 3;
    const hasCourseList = /授業一覧|資料一覧/.test(value) && element.querySelectorAll("a, button").length >= 4;
    return hasSearchWord && (hasControl || element.classList.contains("searchArea")) && !hasLargeResult && !hasCourseList;
  }

  function searchPanelTargets() {
    const candidates = Array.from(document.querySelectorAll(
      "#funcContent .searchArea, #funcContent [class*='searchCondition'], " +
      "#funcContent [id*='searchArea'], #funcContent [id*='SearchArea'], " +
      "#funcLeftContent .searchArea, #funcLeftContent [class*='searchCondition']"
    ));
    return Array.from(new Set(candidates.filter(looksLikeSearchPanel)));
  }

  function associatedSearchToggles(panels) {
    if (!panels.length) return [];
    return Array.from(document.querySelectorAll(".closeSearchArea, .openSearchArea, [title*='検索条件'], [title*='検索エリア']"))
      .filter((control) => {
        const scope = control.closest("form, #funcLeftContent, #funcContent");
        return panels.some((panel) => scope && scope.contains(panel));
      });
  }

  function applySearchVisibility(visible, reason) {
    restorePreviouslyHiddenSearch(reason);
    const panels = searchPanelTargets();
    panels.forEach((element) => setHidden(element, !visible, reason));
    associatedSearchToggles(panels).forEach((element) => setHidden(element, !visible, reason));
  }

  function applyAssignmentSearchVisibility(settings) {
    restorePreviouslyHiddenSearch("assignment-search");
    if (!isAssignmentContext()) return;
    applySearchVisibility(settings.showAssignmentSearchPanel !== false, "assignment-search");
  }

  function isMaterialsContext() {
    return /授業資料/.test(pageDescriptor());
  }

  function applyMaterialsSearchVisibility(settings) {
    restorePreviouslyHiddenSearch("materials-search");
    if (!isMaterialsContext()) return;
    applySearchVisibility(settings.showMaterialsSearchPanel !== false, "materials-search");
  }

  function memoRelatedNodes() {
    const nodes = new Set(document.querySelectorAll(
      ".memoArea, [class*='memoArea'], [id*='memoArea'], [id*='MemoArea'], " +
      ".dispJugyoMemo, [class*='dispJugyoMemo'], [id*='jugyoMemo'], [name*='jugyoMemo'], " +
      "[id*='JugyoMemo'], [name*='JugyoMemo'], [data-p-label='授業メモ'], [title*='授業メモ']"
    ));
    document.querySelectorAll("input[id*='jugyoMemo'], input[name*='jugyoMemo'], textarea[id*='jugyoMemo']").forEach((input) => {
      nodes.add(input);
      let sibling = input.nextElementSibling;
      let inspected = 0;
      while (sibling && inspected < 4) {
        if (sibling.matches(".ui-message, img.spaceHalfEm, button, .inlineBlock")) nodes.add(sibling);
        sibling = sibling.nextElementSibling;
        inspected += 1;
      }
    });
    return Array.from(nodes);
  }

  function applyFeatureVisibility(settings) {
    FEATURE_RULES.forEach((rule) => {
      const visible = settings[rule.setting] !== false;
      classProfileControlsByLabels(rule.labels).forEach((control) => setHidden(visibilityTarget(control), !visible, rule.setting));
    });

    const scheduleVisible = settings.showMyScheduleAdd !== false;
    document.querySelectorAll(".myscheduleArea").forEach((element) => setHidden(element, !scheduleVisible, "my-schedule"));
    controlsByLabels(["マイスケジュール追加"]).forEach((control) => setHidden(visibilityTarget(control), !scheduleVisible, "my-schedule"));

    const memoVisible = settings.showLessonMemo !== false;
    memoRelatedNodes().forEach((element) => setHidden(element, !memoVisible, "lesson-memo"));
    controlsByLabels(["メモ", "メモ登録", "授業メモ"]).forEach((control) => setHidden(visibilityTarget(control), !memoVisible, "lesson-memo"));

    applyTopMenuVisibility(settings);
  }


  function applyPortalConsolidation(settings) {
    const consolidate = settings.portalConsolidationEnabled !== false && settings.dashboardEnabled !== false;
    document.documentElement.classList.toggle("unipa-dashboard-consolidated", consolidate);
    setHidden(document.getElementById("portalSupport"), consolidate, "dashboard-merged-support");
  }

  function applyPortalMainVisibility(settings) {
    const flattened = settings.showPortalMain === false;
    document.querySelectorAll("#portalCont .ui-panel.ui-widget.ui-widget-content.ui-corner-all.portalMain, #mainWrapBottomPortal .ui-panel.ui-widget.ui-widget-content.ui-corner-all.portalMain")
      .forEach((element) => element.classList.toggle("unipa-portal-main-flattened", flattened));
  }

  function isClassProfilePage() {
    return Boolean(document.querySelector(".cpTopArea, .jugyoListArea, [id*='cpTopArea'], [id*='jugyoList']"));
  }

  const WEEKDAY_EXPAND_RULES = [
    { day: "月", setting: "classProfileAutoExpandMon" },
    { day: "火", setting: "classProfileAutoExpandTue" },
    { day: "水", setting: "classProfileAutoExpandWed" },
    { day: "木", setting: "classProfileAutoExpandThu" },
    { day: "金", setting: "classProfileAutoExpandFri" },
    { day: "土", setting: "classProfileAutoExpandSat" },
    { day: "日", setting: "classProfileAutoExpandSun" }
  ];

  const WEEKDAY_CHARS = WEEKDAY_EXPAND_RULES.map((rule) => rule.day);

  function clearForeignCourseColors() {
    if (!namespace.courseColors) return;
    // ダッシュボードの色分けは ui_renderer が所有するため消さない
    const panel = document.getElementById(namespace.constants?.PANEL_ID || "");
    document.querySelectorAll(".unipa-course-colored, .unipa-course-colored--row, .unipa-course-colored--cell, .unipa-weekday-colored")
      .forEach((element) => {
        if (panel && (element === panel || panel.contains(element))) return;
        namespace.courseColors.clearCourseColor(element);
      });
  }

  function applyCourseColors(settings) {
    if (!namespace.courseColors) return;
    const enabled = settings.courseColorCodingEnabled !== false;
    clearForeignCourseColors();
    if (!enabled) return;
    // 授業カード（ポータル・時間割の lessonArea）
    document.querySelectorAll("#portalCont .lessonArea, #funcContent .lessonArea").forEach((card) => {
      const title = normalize(card.querySelector(".lessonTitle")?.textContent);
      if (title) namespace.courseColors.applyCourseColor(card, title);
      const periodText = normalize(card.querySelector(".lessonHead .period, .lessonHead")?.textContent);
      const dayMatch = periodText.match(/^([月火水木金土日])/) || [];
      const periodMatch = periodText.match(/(\d{1,2})\s*(?:時限|限|講時|校時)?/) || [];
      const badges = card.querySelectorAll(".lessonHead .period, .lessonHead");
      if (dayMatch[1]) {
        badges.forEach((badge) => {
          if (badge.closest("[data-unipa-extension='true']")) return;
          namespace.courseColors.applyWeekdayColor(badge, dayMatch[1], { period: periodMatch[1] });
        });
      } else if (/オンデマンド/i.test(card.textContent || "")) {
        badges.forEach((badge) => {
          if (badge.closest("[data-unipa-extension='true']")) return;
          namespace.courseColors.applyWeekdayColor(badge, null, { ondemand: true });
        });
      }
    });
    // 科目リンク（公式 a.ctrl-globalFixed）の着色は廃止
    // クラスプロファイルの科目行
    if (isClassProfilePage()) {
      document.querySelectorAll(".jugyoListArea tr, .jugyoListArea .ui-panel").forEach((row) => {
        if (row.closest("[data-unipa-extension='true']")) return;
        const key = normalize(row.querySelector("th, td, .ui-panel-title")?.textContent);
        if (key) namespace.courseColors.applyCourseColor(row, key);
      });
    }
  }

  function applyHeaderLogoReplacement(settings) {
    const enabled = settings.replaceHeaderLogoEnabled !== false;
    // 誤って置換済みの右上ボタン画像があれば先に戻す
    document.querySelectorAll("img[data-unipa-logo-replaced='true']").forEach((img) => {
      if (!isHeaderLogoImage(img)) restoreHeaderLogo(img);
    });
    if (!enabled) {
      document.querySelectorAll("#headerForm img[data-unipa-logo-replaced='true']").forEach((img) => restoreHeaderLogo(img));
      return;
    }
    document.querySelectorAll("#headerForm > header > a:first-child img, #headerForm img[src*='upLogo' i]").forEach((img) => {
      if (img.closest("[data-unipa-extension='true']")) return;
      if (!isHeaderLogoImage(img)) return;
      if (img.dataset.unipaLogoReplaced === "true") return;
      if (!img.dataset.unipaOriginalSrc) {
        img.dataset.unipaOriginalSrc = img.getAttribute("src") || img.src || "";
        img.dataset.unipaOriginalHeight = img.getAttribute("height") || "";
      }
      try {
        img.src = chrome.runtime.getURL("icons/active/icon-48.png");
      } catch (_error) {
        return;
      }
      img.setAttribute("height", "48");
      img.dataset.unipaLogoReplaced = "true";
    });
  }

  // 大学ロゴ本体だけを対象にする（右上の setting/favorite/logout 等は除外）
  function isHeaderLogoImage(img) {
    if (!img || img.closest(".headerBtn, nav")) return false;
    if (img.closest("#headerForm > header > a:first-child")) return true;
    const original = img.dataset.unipaOriginalSrc || img.getAttribute("src") || "";
    return /upLogo|univLogo/i.test(original);
  }

  function restoreHeaderLogo(img) {
    if (img.dataset.unipaOriginalSrc) img.setAttribute("src", img.dataset.unipaOriginalSrc);
    if (img.dataset.unipaOriginalHeight) img.setAttribute("height", img.dataset.unipaOriginalHeight);
    else img.removeAttribute("height");
    delete img.dataset.unipaLogoReplaced;
    delete img.dataset.unipaOriginalSrc;
    delete img.dataset.unipaOriginalHeight;
  }

  // クラスプロファイルの科目名を読み取り、未提出課題がある科目に目印を付ける
  let assignmentMarkRunning = false;
  let assignmentMarkAt = 0;

  function normalizeCourseKey(value) {
    return String(value || "")
      .normalize("NFKC")
      .replace(/【[^】]*】/g, "")
      .replace(/[(（]\d{2,}[)）]/g, "")
      .replace(/ui-button/gi, "")
      .replace(/[（）()[\]［］「」『』]/g, "")
      .replace(/[\s　]+/g, "")
      .toLowerCase();
  }

  // 「科目名(数字コード)」形式から科目名部分だけを取り出す
  function courseNameFromText(text) {
    const raw = String(text || "");
    const m = raw.match(/(.+?)[（(]\d{2,}[)）]/);
    return normalizeCourseKey(m ? m[1] : raw);
  }

  function clearCourseFlags() {
    document.querySelectorAll(".unipa-assignment-flag, .unipa-questionnaire-flag, .unipa-clear-flag, .unipa-count-flag, .unipa-count-sub-flag").forEach((element) => element.remove());
    document.querySelectorAll("[data-unipa-assignment-count]").forEach((element) => delete element.dataset.unipaAssignmentCount);
    document.querySelectorAll("[data-unipa-questionnaire-count]").forEach((element) => delete element.dataset.unipaQuestionnaireCount);
    document.querySelectorAll("[data-unipa-clear-mark]").forEach((element) => delete element.dataset.unipaClearMark);
    document.querySelectorAll("[data-unipa-count-mark]").forEach((element) => delete element.dataset.unipaCountMark);
  }

  // 件数マップから科目キーに一致する件数を返す（完全一致優先、4文字以上は部分一致で救済）
  function matchCount(counts, key) {
    if (!key) return 0;
    if (counts.has(key)) return counts.get(key);
    if (key.length < 4) return 0;
    for (const [candidate, n] of counts) {
      if (candidate.includes(key) || key.includes(candidate)) return n;
    }
    return 0;
  }

  function syncCourseFlag(row, cell, flagClass, dataKey, count, text) {
    const prev = Number(row.dataset[dataKey] || 0);
    if (prev === count && (count === 0 || row.querySelector(`.${flagClass}`))) return;
    row.querySelectorAll(`.${flagClass}`).forEach((element) => element.remove());
    delete row.dataset[dataKey];
    if (count <= 0) return;
    const flag = document.createElement("span");
    flag.className = flagClass;
    flag.dataset.unipaExtension = "true";
    flag.textContent = text;
    cell.prepend(flag, document.createTextNode(" "));
    row.dataset[dataKey] = String(count);
  }

  async function markCoursesWithAssignments(settings) {
    if (assignmentMarkRunning) return;
    const showAssignments = settings.markAssignmentCoursesEnabled !== false;
    const showQuestionnaires = settings.markQuestionnaireCoursesEnabled !== false;
    const debug = (message, extra) => namespace.utils.debugLog?.("course-mark", message, extra);
    if ((!showAssignments && !showQuestionnaires) || !isClassProfilePage()) {
      clearCourseFlags();
      return;
    }
    if (Date.now() - assignmentMarkAt < 5000) return;
    assignmentMarkRunning = true;
    try {
      const keys = namespace.constants.storageKeys;
      const result = await namespace.storage.read([keys.deadlineEntries, keys.submittedCache, keys.questionnaireEntries, keys.questionnaireCourseMap, keys.courseServerCounts]);
      const assignmentCounts = new Map();
      if (showAssignments) {
        const entries = namespace.utils.normalizeStoredList(result[keys.deadlineEntries]);
        const submittedCache = result[keys.submittedCache] || {};
        entries.forEach((item) => {
          if (!item?.lessonName) return;
          if (namespace.dataProcessor?.isSubmitted?.(item, submittedCache)) return;
          if (namespace.dataProcessor?.isExpired?.(item)) return;
          const key = normalizeCourseKey(item.lessonName);
          if (!key) return;
          assignmentCounts.set(key, (assignmentCounts.get(key) || 0) + 1);
        });
      }
      // アンケートには科目名が無いため、タイトルとの突合で科目を推定する。
      // クラスプロファイルで学習した対応表（ID→科目）を優先する。
      const questionnaireCounts = new Map();
      const questionnaireTitles = new Map();
      if (showQuestionnaires) {
        const entries = namespace.utils.normalizeStoredList(result[keys.questionnaireEntries]);
        const courseMap = { ...(result[keys.questionnaireCourseMap] || {}) };
        entries.forEach((item) => {
          if (!["unanswered", "in_progress"].includes(item?.status)) return;
          // 学生向け・期限切れは科目badge対象外 (回答不能または科目無関係)
          if (namespace.scanner?.isStudentTargeted?.(item) || item?.studentTargeted) return;
          if (namespace.dataProcessor?.isExpired?.(item)) return;
          const mapped = courseMap[item.id];
          const key = normalizeCourseKey(mapped || item.title);
          if (!key) return;
          questionnaireCounts.set(key, (questionnaireCounts.get(key) || 0) + 1);
          const titles = questionnaireTitles.get(key) || [];
          if (titles.length < 3) titles.push(String(item.title || "").slice(0, 40));
          questionnaireTitles.set(key, titles);
        });
      }
      assignmentMarkAt = Date.now();
      debug("集計", { assignmentKeys: assignmentCounts.size, questionnaireKeys: questionnaireCounts.size });
      debug("集計内訳", {
        assignments: Array.from(assignmentCounts.keys()).slice(0, 20),
        questionnaires: Array.from(questionnaireCounts.keys()).slice(0, 20),
        questionnaireTitles: Object.fromEntries(Array.from(questionnaireTitles.entries()).slice(0, 10))
      });
      if (!assignmentCounts.size && !questionnaireCounts.size) {
        debug("データ無し", { reason: "未提出課題・未回答アンケートの取得データが空です。課題画面とアンケート一覧を一度開いてください。" });
      }
      // 公式残り件数との突合。不一致は×1類の誤表示検証材料として記録する（表示は変えない）。
      if (showAssignments) {
        const serverCounts = result[keys.courseServerCounts] || {};
        Object.entries(serverCounts).forEach(([course, record]) => {
          const serverTask = record?.buttons?.["課題提出"];
          if (!serverTask?.hasBadge) return;
          const computed = matchCount(assignmentCounts, normalizeCourseKey(course));
          if (computed !== serverTask.remaining) {
            debug("server突合不一致", { course, computed, server: serverTask.remaining });
          }
        });
      }
      // データが1件も無い場合は「なし」判定ができないため何も付けない
      const hasPendingData = assignmentCounts.size > 0 || questionnaireCounts.size > 0;
      const countStyle = settings.courseFlagCountEnabled !== false;
      const processed = new Set();
      const handleHost = (host, nameEl, key) => {
        if (!host || !nameEl || processed.has(nameEl)) return;
        processed.add(nameEl);
        if (host.closest("[data-unipa-extension='true']")) return;
        const assignmentCount = showAssignments ? matchCount(assignmentCounts, key) : 0;
        const questionnaireCount = showQuestionnaires ? matchCount(questionnaireCounts, key) : 0;
        // 課題バッジは未回答アンケートを含む合計件数で表示する。
        // アンケート単独バッジは廃止し、課題あり時は赤、課題なし時は黄で示す。
        const combinedCount = assignmentCount + questionnaireCount;
        const showBadge = settings.profileTaskBadgeEnabled !== false;
        // 廃止した旧バッジの残骸除去
        nameEl.querySelectorAll(".unipa-assignment-flag, .unipa-questionnaire-flag").forEach((element) => element.remove());
        if (!showBadge) {
          nameEl.querySelectorAll(".unipa-clear-flag, .unipa-count-flag, .unipa-count-sub-flag").forEach((element) => element.remove());
          return;
        }
        // 未対応が何も無い科目は件数0で示す（データ自体が空の場合は付けない）
        const isClear = assignmentCount === 0 && questionnaireCount === 0 && hasPendingData;
        if (countStyle) {
          syncCourseFlag(nameEl, nameEl, "unipa-clear-flag", "unipaClearMark", 0, "");
          if (combinedCount > 0) {
            const flagClass = assignmentCount > 0 ? "unipa-count-flag" : "unipa-count-sub-flag";
            const otherClass = assignmentCount > 0 ? "unipa-count-sub-flag" : "unipa-count-flag";
            nameEl.querySelectorAll(`.${otherClass}`).forEach((element) => element.remove());
            syncCourseFlag(nameEl, nameEl, flagClass, "unipaCountMark", 1, `×${combinedCount}`);
          } else if (isClear) {
            syncCourseFlag(nameEl, nameEl, "unipa-clear-flag", "unipaClearMark", 1, "０");
          }
        } else {
          // 従来表示 (件数表示OFF時)
          syncCourseFlag(nameEl, nameEl, "unipa-questionnaire-flag", "unipaQuestionnaireCount",
            questionnaireCount, questionnaireCount > 1 ? `アンケートあり×${questionnaireCount}` : "アンケートあり");
          syncCourseFlag(nameEl, nameEl, "unipa-assignment-flag", "unipaAssignmentCount",
            combinedCount, combinedCount > 1 ? `課題あり×${combinedCount}` : "課題あり");
          syncCourseFlag(nameEl, nameEl, "unipa-clear-flag", "unipaClearMark", isClear ? 1 : 0, "なし");
        }
      };
      // 方式0:公式の科目リンクを直接評価（曜日パネル内の科目リンク等）。
      // 曜日コンテナ自体は科目ではないため、リンク単位で目印を付ける。
      document.querySelectorAll("a.ctrl-globalFixed").forEach((link) => {
        if (link.closest("[data-unipa-extension='true']")) return;
        const host = link.closest("div, li, td") || link;
        // コンテナ内の他目印ではスキップしない (パネル側のなし旗で自己ブロックするため)。
        // 重複は syncCourseFlag の同クラス除去 + 方式2の包含スキップで防ぐ。
        const key = normalizeCourseKey(link.textContent);
        if (!key) return;
        handleHost(host, link, key);
      });
      // 方式1：「科目名(数字コード)」を持つテキストから直接検出（表記ゆれに強い）
      document.querySelectorAll(".jugyoListArea, .cpTopArea").forEach((scope) => {
        let walker = null;
        try {
          walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
        } catch (_error) {
          return;
        }
        while (walker.nextNode()) {
          const node = walker.currentNode;
          const m = String(node.textContent || "").match(/(.+?)[（(]\d{2,}[)）]/);
          if (!m) continue;
          const nameEl = node.parentElement;
          if (!nameEl) continue;
          const host = nameEl.closest("td, th, li, .ui-panel, div, p") || nameEl;
          handleHost(host, nameEl, normalizeCourseKey(m[1]));
        }
      });
      // 方式2：コード表記の無い行は従来どおり行単位で処理（方式1で目印済みの行は除外）
      // 曜日コンテナ (.yobiContArea) は科目ではないため対象外（中の科目リンクは方式0で評価済み）
      let scanned = 0;
      document.querySelectorAll(".jugyoListArea tr, .jugyoListArea .ui-panel").forEach((row) => {
        if (row.classList?.contains("yobiContArea")) return;
        if (row.querySelector(".unipa-assignment-flag, .unipa-questionnaire-flag, .unipa-clear-flag, .unipa-count-flag, .unipa-count-sub-flag")) return;
        const cell = row.querySelector("th, td, .ui-panel-title") || row;
        scanned += 1;
        handleHost(row, cell, courseNameFromText(cell.textContent));
      });
      debug("行走査", {
        scanned,
        flags: document.querySelectorAll(".unipa-assignment-flag, .unipa-questionnaire-flag, .unipa-clear-flag, .unipa-count-flag, .unipa-count-sub-flag").length
      });
    } catch (_error) {
      // 読み取り失敗時は表示だけ据え置く
    } finally {
      assignmentMarkRunning = false;
    }
  }

  // javascript: href付き要素のclick()はCSP違反ログを出すため、
  // 発火中だけhrefを外して既定動作の遷移を抑止する (紐付きハンドラは通常通り実行される)
  function clickWithoutJavascriptNav(control) {
    if (!control?.click) return;
    const anchor = control.closest?.("a[href^='javascript:']");
    if (!anchor) {
      control.click();
      return;
    }
    const href = anchor.getAttribute("href");
    anchor.removeAttribute("href");
    try {
      control.click();
    } finally {
      window.setTimeout(() => {
        try {
          if (anchor.isConnected) anchor.setAttribute("href", href);
        } catch (_error) {}
      }, 0);
    }
  }

  function expandClassProfileAccordions(settings) {    if (settings.classProfileAutoExpandEnabled !== true || !isClassProfilePage()) return;
    const days = WEEKDAY_EXPAND_RULES.filter((rule) => settings[rule.setting] !== false).map((rule) => rule.day);
    const expandOthers = settings.classProfileAutoExpandOthers !== false;
    if (!days.length && !expandOthers) return;
    const debug = (message, extra) => namespace.utils.debugLog?.("expand", message, extra);
    // 更新wizard動作中は展開しない。並行Ajaxが「別の画面で操作されました」を誘発する。
    // 巡回は非表示linkも取得できるため展開不要。
    // パネル描画前の初回burstに備えsessionStorage印も見る (storage判定はmainの起動順で間に合わないため)。
    let wizardActive = Boolean(document.getElementById("unipa-update-wizard"));
    if (!wizardActive) {
      try {
        wizardActive = sessionStorage.getItem("unipa.update.wizard.active") === "1";
      } catch (_error) {}
    }
    if (wizardActive) {
      debug("skip", { reason: "wizard-active" });
      return;
    }
    // 見出しテキストから「曜日」か「その他」かを判定する。
    // 本文中の【火曜日オンデマンド型授業】のような曜日表記に惑わされないよう、
    // オンデマンド表記を最優先する。
    function classifyTitle(text) {
      const clean = normalize(text);
      if (!clean) return "unknown";
      if (/オンデマンド/.test(clean)) return "others";
      return WEEKDAY_CHARS.find((day) => clean.includes(`${day}曜`) || clean.startsWith(day)) || "others";
    }
    // 見出しが無い場合は全体テキストで代用するが、本文由来の曜日ヒットは弱い根拠とする。
    // その曜日がONなら開き、OFFでも「その他」ONなら開く。
    function shouldExpand(titleText, fallbackText) {
      const kind = classifyTitle(titleText);
      if (kind === "unknown" && fallbackText !== undefined) {
        const fallback = classifyTitle(fallbackText);
        if (fallback === "unknown" || fallback === "others") return expandOthers;
        return days.includes(fallback) || expandOthers;
      }
      if (kind === "unknown" || kind === "others") return expandOthers;
      return days.includes(kind);
    }
    function accordionContent(header) {
      const direct = header.nextElementSibling;
      if (direct?.classList.contains("ui-accordion-content")) return direct;
      return header.closest(".ui-accordion")?.querySelector(":scope > .ui-accordion-content") || null;
    }
    try {
      document.querySelectorAll(".ui-accordion-header:not([data-unipa-expanded='true'])").forEach((header) => {
        const label = normalize(header.textContent).slice(0, 24);
        const expanded = header.getAttribute("aria-expanded") === "true";
        const content = accordionContent(header);
        const hidden = content ? getComputedStyle(content).display === "none" : !expanded;
        if (!hidden) {
          header.dataset.unipaExpanded = "true";
          debug("skip", { label, reason: "already-open" });
          return;
        }
        if (!shouldExpand(header.textContent)) {
          debug("skip", { label, reason: "day-off" });
          return;
        }
        header.dataset.unipaExpanded = "true";
        debug("expand", { label, kind: "accordion" });
        clickWithoutJavascriptNav(header);
      });
    } catch (error) {
      debug("accordion-error", { message: error?.message || String(error) });
    }
    try {
      document.querySelectorAll("#funcLeftContent .yobiContArea:not([data-unipa-expanded='true'])").forEach((panel) => {
        const titlebar = panel.querySelector(":scope > .ui-panel-titlebar");
        const label = normalize((titlebar || panel).textContent).slice(0, 24);
        const toggler = panel.querySelector(":scope > .ui-panel-titlebar .ui-panel-titlebar-icon");
        // トグラーが無い構成ではタイトルバー自体を押す（無い場合は何もしない）
        const control = toggler || titlebar;
        if (!control) {
          debug("skip", { label, reason: "no-toggler" });
          return;
        }
        const content = toggler ? sidebarPanelContent(toggler) : panel.querySelector(":scope > .ui-panel-content");
        if (content && getComputedStyle(content).display !== "none") {
          panel.dataset.unipaExpanded = "true";
          debug("skip", { label, reason: "already-open" });
          return;
        }
        const titleText = titlebar ? titlebar.textContent : undefined;
        const fallbackText = titlebar ? undefined : panel.textContent;
        if (!shouldExpand(titleText, fallbackText)) {
          debug("skip", { label, reason: "day-off" });
          return;
        }
        panel.dataset.unipaExpanded = "true";
        debug("expand", { label, kind: toggler ? "yobi" : "yobi-titlebar" });
        clickWithoutJavascriptNav(control);
      });
    } catch (error) {
      debug("yobi-error", { message: error?.message || String(error) });
    }
  }

  function sidebarPanelContent(toggler) {
    const panel = toggler.closest(".yobiContArea, .ui-panel");
    if (!panel) return null;
    return panel.querySelector(":scope > .ui-panel-content");
  }

  function toggleSidebarFallback(toggler, wasVisible) {
    const content = sidebarPanelContent(toggler);
    if (!content) return;
    const currentlyVisible = getComputedStyle(content).display !== "none";
    if (currentlyVisible !== wasVisible) return;
    const nextVisible = !wasVisible;
    content.style.display = nextVisible ? "block" : "none";
    content.hidden = !nextVisible;
    const panel = toggler.closest(".ui-panel");
    const collapsed = panel?.querySelector("input[id$='_collapsed']");
    if (collapsed) collapsed.value = nextVisible ? "false" : "true";
    toggler.querySelector(".ui-icon")?.classList.toggle("ui-icon-plusthick", !nextVisible);
    toggler.querySelector(".ui-icon")?.classList.toggle("ui-icon-minusthick", nextVisible);
  }

  function auditHiddenElements(scope) {
    const root = scope || document;
    const seen = new Map();
    const collect = (list) => {
      Array.from(list || []).forEach((element) => {
        if (!element || seen.has(element)) return;
        seen.set(element, {
          tag: String(element.tagName || "").toLowerCase(),
          id: element.id || "",
          hiddenAttr: Boolean(element.hasAttribute?.("hidden")),
          helperHidden: Boolean(element.classList?.contains("ui-helper-hidden")),
          ours: Boolean(element.classList?.contains(HIDDEN_CLASS)),
          reason: element.dataset?.unipaHiddenReason || "",
          inlineDisplayNone: element.style?.display === "none",
          text: String(element.innerText || element.textContent || "").replace(/[\s　]+/g, " ").trim().slice(0, 40)
        });
      });
    };
    collect(root.querySelectorAll?.("[hidden], .ui-helper-hidden, .unipa-user-hidden"));
    collect(Array.from(root.querySelectorAll?.("[style]") || []).filter((element) => element.style?.display === "none"));
    return Array.from(seen.values())
      .filter((entry) => entry.hiddenAttr || entry.helperHidden || entry.ours || entry.inlineDisplayNone)
      .slice(0, 60);
  }

  function auditTabWhitespace() {
    const extActive = document.documentElement?.classList.contains("unipa-ext-active") === true;
    const boxOf = (style) => ({
      top: style.paddingTop,
      right: style.paddingRight,
      bottom: style.paddingBottom,
      left: style.paddingLeft
    });
    const marginOf = (style) => ({
      top: style.marginTop,
      right: style.marginRight,
      bottom: style.marginBottom,
      left: style.marginLeft
    });
    return Array.from(document.querySelectorAll(".ui-tabs")).map((tabs, index) => {
      const container = tabs.querySelector(":scope > .ui-tabs-panels");
      const containerStyle = container ? getComputedStyle(container) : null;
      const containerPadding = containerStyle ? boxOf(containerStyle) : null;
      const containerMargin = containerStyle ? marginOf(containerStyle) : null;
      const panels = container ? Array.from(container.querySelectorAll(":scope > .ui-tabs-panel")) : [];
      const panelInfos = panels.map((panel) => {
        const style = getComputedStyle(panel);
        const hidden = Boolean(panel.hidden) || panel.classList.contains("ui-helper-hidden") || style.display === "none";
        return {
          id: panel.id || "",
          hidden,
          padding: boxOf(style),
          margin: marginOf(style)
        };
      });
      const visible = panelInfos.filter((panel) => !panel.hidden);
      const allZero = (paddings) => ["top", "right", "bottom", "left"].every((side) => paddings[side] === "0px");
      const trimmed = extActive
        && (!containerPadding || allZero(containerPadding))
        && visible.every((panel) => allZero(panel.padding));
      return {
        index,
        tabsId: tabs.id || "",
        extActive,
        containerPadding,
        containerMargin,
        totalPanels: panelInfos.length,
        visiblePanels: visible.length,
        panels: panelInfos,
        trimmed
      };
    });
  }

  // 授業資料一覧のページネータ（一括DLは列保存の横）。表頭に授業資料名がある画面のみ。既定OFF。
  function injectMaterialBulkButton() {
    if (currentSettings?.materialBulkDownloadEnabled !== true) {
      document.querySelectorAll("[data-unipa-material-bulk='true']").forEach((element) => element.remove());
      document.getElementById("unipa-material-group-dialog")?.remove();
      return;
    }
    const tables = Array.from(document.querySelectorAll("#funcContent table, .ui-datatable table"));
    const isMaterialList = tables.some((table) =>
      Array.from(table.querySelectorAll("thead th")).some((cell) => /授業資料名/.test(cell.textContent || "")));
    if (!isMaterialList) return;
    document.querySelectorAll(".ui-paginator .btnSelectColLocation").forEach((slot) => {
      if (slot.querySelector("[data-unipa-material-bulk='true']")) return;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "ui-button ui-widget ui-state-default ui-corner-all ui-button-text-only";
      button.dataset.unipaMaterialBulk = "true";
      button.dataset.unipaExtension = "true";
      button.title = "この一覧の添付資料をグループ別フォルダに分けてダウンロードします";
      const label = document.createElement("span");
      label.className = "ui-button-text ui-c";
      label.textContent = "一括DL";
      button.append(label);
      button.addEventListener("click", openMaterialGroupDialog);
      const toggler = slot.querySelector("#funcForm\\:jgdocList\\:toggler, [id$=':toggler']");
      if (toggler) toggler.insertAdjacentElement("afterend", button);
      else slot.append(button);
    });
  }

  // 資料名選択ダイアログ。行の授業資料名から候補を作る。
  function openMaterialGroupDialog() {
    document.getElementById("unipa-material-group-dialog")?.remove();
    const seen = new Map();
    document.querySelectorAll("td.colSizeTitle a").forEach((link) => {
      if (link.closest("[data-unipa-extension='true']")) return;
      const title = String(link.textContent || "").replace(/[\s　]+/g, " ").trim();
      if (!title || seen.has(title)) return;
      const row = link.closest("tr");
      const group = String(row?.querySelector("td:first-child")?.textContent || "").replace(/[\s　]+/g, " ").trim();
      seen.set(title, group);
    });
    const titles = Array.from(seen.keys());
    const root = document.createElement("div");
    root.id = "unipa-material-group-dialog";
    root.dataset.unipaExtension = "true";
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-label", "ダウンロードする授業資料の選択");
    const body = document.createElement("div");
    body.className = "unipa-material-group-dialog__body";
    const heading = document.createElement("strong");
    heading.textContent = "DLする授業資料";
    body.append(heading);
    const note = document.createElement("p");
    note.textContent = "選択資料を「k-smappyon/科目/授業資料名」フォルダに分け、「授業資料名_ファイル名」で保存します。複数保存の許可を求められたら許可してください。";
    body.append(note);
    const list = document.createElement("div");
    list.className = "unipa-material-group-dialog__list";
    const boxes = titles.map((title) => {
      const item = document.createElement("label");
      item.className = "unipa-material-group-dialog__item";
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = true;
      box.value = title;
      const caption = document.createElement("span");
      caption.textContent = seen.get(title) ? `${title}（${seen.get(title)}）` : title;
      item.append(box, caption);
      list.append(item);
      return box;
    });
    body.append(list);
    const actions = document.createElement("div");
    actions.className = "unipa-material-group-dialog__actions";
    const close = document.createElement("button");
    close.type = "button";
    close.className = "ui-button ui-widget ui-state-default ui-corner-all ui-button-text-only";
    close.textContent = "閉じる";
    close.addEventListener("click", () => root.remove());
    const start = document.createElement("button");
    start.type = "button";
    start.className = "ui-button ui-widget ui-state-default ui-corner-all ui-button-text-only";
    start.textContent = "DL開始";
    start.addEventListener("click", () => {
      const selected = boxes.filter((box) => box.checked).map((box) => box.value);
      if (!selected.length) return;
      root.remove();
      try {
        const run = namespace.updateWizard?.downloadMaterials?.([], { materials: selected });
        if (run?.catch) run.catch((error) => console.error("[k-smappyon] material download failed", error));
      } catch (error) {
        console.error("[k-smappyon] material download failed", error);
      }
    });
    actions.append(close, start);
    body.append(actions);
    root.append(body);
    document.body.append(root);
  }

  function repairDialogControls() {
    document.querySelectorAll(".ui-dialog .ui-dialog-titlebar").forEach((titlebar) => {
      const dialog = titlebar.closest(".ui-dialog");
      let control = titlebar.querySelector(".ui-dialog-titlebar-close");
      if (!control) {
        control = document.createElement("button");
        control.type = "button";
        control.className = "ui-dialog-titlebar-close unipa-dialog-close unipa-dialog-close-fallback";
        control.dataset.unipaExtension = "true";
        control.addEventListener("click", () => {
          if (!dialog) return;
          dialog.style.display = "none";
          dialog.setAttribute("aria-hidden", "true");
          const overlays = Array.from(document.querySelectorAll(".ui-widget-overlay"))
            .filter((overlay) => getComputedStyle(overlay).display !== "none");
          overlays.at(-1)?.remove();
        });
        titlebar.append(control);
      }
      control.classList.add("unipa-dialog-close");
      control.setAttribute("aria-label", control.getAttribute("aria-label") || "ダイアログを閉じる");
      control.setAttribute("title", control.getAttribute("title") || "閉じる");
      if (!control.querySelector(".ui-icon")) {
        const icon = document.createElement("span");
        icon.className = "ui-icon ui-icon-closethick";
        control.prepend(icon);
      }
    });
  }

  function repairChoiceControls() {
    document.querySelectorAll(".ui-chkbox-box, .ui-radiobutton-box").forEach((box) => {
      box.classList.add("unipa-choice-control");
      const wrapper = box.closest(".ui-chkbox, .ui-radiobutton");
      const input = wrapper?.querySelector("input[type='checkbox'], input[type='radio']");
      if (input) {
        box.setAttribute("role", input.type === "radio" ? "radio" : "checkbox");
        box.setAttribute("aria-checked", String(Boolean(input.checked)));
      }
    });
  }

  function hideOpenSelectPanels(event) {
    if (document.documentElement.dataset.unipaExtensionEnabled === "false") return;
    if (event?.target?.closest?.(".ui-selectonemenu-panel")) return;
    document.querySelectorAll(".ui-selectonemenu-panel").forEach((panel) => {
      if (panel.style.display === "none") return;
      const style = getComputedStyle(panel);
      if (style.display !== "none" && style.visibility !== "hidden") panel.style.display = "none";
    });
  }

  function installInteractionRepairs() {
    if (listenersInstalled) return;
    listenersInstalled = true;

    document.addEventListener("scroll", hideOpenSelectPanels, { passive: true, capture: true });

    document.addEventListener("click", (event) => {
      const submit = event.target.closest?.("button, input[type='submit'], input[type='button']");
      const isAjaxSubmit = (submit?.getAttribute?.("onclick") || "").includes("PrimeFaces.ab");
      if (submit && !isAjaxSubmit && document.documentElement.dataset.unipaExtensionEnabled !== "false" && !submit.closest?.("[data-unipa-extension='true']") && !submit.disabled) {
        const now = Date.now();
        const last = Number(submit.dataset.unipaBusyAt) || 0;
        if (now - last < 2000) {
          event.preventDefault();
          event.stopImmediatePropagation();
          return;
        }
        submit.dataset.unipaBusyAt = String(now);
        setTimeout(() => {
          if (submit.dataset.unipaBusyAt === String(now)) delete submit.dataset.unipaBusyAt;
        }, 2500);
      }
      const panelHeader = event.target.closest?.("#funcLeftContent .yobiContArea > .ui-panel-titlebar");
      if (panelHeader && !event.target.closest("a, button")) {
        clickWithoutJavascriptNav(panelHeader.querySelector(".ui-panel-titlebar-icon"));
      }

      const toggler = event.target.closest?.("#funcLeftContent .yobiContArea .ui-panel-titlebar-icon");
      if (toggler) {
        const content = sidebarPanelContent(toggler);
        const wasVisible = content ? getComputedStyle(content).display !== "none" : false;
        setTimeout(() => toggleSidebarFallback(toggler, wasVisible), 180);
      }
    }, true);

    document.addEventListener("change", (event) => {
      const input = event.target?.matches?.("input[type='checkbox'], input[type='radio']") ? event.target : null;
      if (!input) return;
      const wrapper = input.closest(".ui-chkbox, .ui-radiobutton");
      const box = wrapper?.querySelector(".ui-chkbox-box, .ui-radiobutton-box");
      if (!box) return;
      box.classList.toggle("ui-state-active", Boolean(input.checked));
      box.setAttribute("aria-checked", String(Boolean(input.checked)));
      if (input.type === "radio" && input.name && input.checked) {
        document.querySelectorAll(`input[type='radio'][name="${CSS.escape(input.name)}"]`).forEach((peer) => {
          if (peer === input) return;
          const peerBox = peer.closest(".ui-radiobutton")?.querySelector(".ui-radiobutton-box");
          peerBox?.classList.remove("ui-state-active");
          peerBox?.setAttribute("aria-checked", "false");
        });
      }
    }, true);

    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      if (event.target?.closest?.(".fr-popup, .fr-toolbar, .fr-element, .sceditor-container")) return;
      const dialogs = Array.from(document.querySelectorAll(".ui-dialog"))
        .filter((dialog) => getComputedStyle(dialog).display !== "none" && getComputedStyle(dialog).visibility !== "hidden");
      const topDialog = dialogs.at(-1);
      clickWithoutJavascriptNav(topDialog?.querySelector(".ui-dialog-titlebar-close"));
    }, true);

    window.addEventListener("resize", scheduleApply, { passive: true });
  }

  function parseDue(text) {
    return namespace.dateUtils?.extractDueDate?.(text) || null;
  }

  function isAssignmentListPage() {
    return /課題一覧/.test(pageDescriptor());
  }

  function assignmentCandidates() {
    const selectors = [
      "[id*='kdiList'] .ui-datalist-item",
      "[id*='KdiList'] .ui-datalist-item",
      ".assignmentList .ui-datalist-item",
      ".kadaiList .ui-datalist-item",
      "#funcContent .ui-datatable-data > tr",
      "#funcContent .ui-datalist-data > .ui-datalist-item"
    ];
    return Array.from(new Set(document.querySelectorAll(selectors.join(","))))
      .filter((item) => /課題|レポート|提出/.test(normalize(item.textContent)));
  }

  function filterAssignmentList(settings = currentSettings || {}) {
    const candidates = assignmentCandidates();
    if (settings.assignmentAutoFilterEnabled === false) {
      candidates.forEach((item) => {
        item.classList.remove("unipa-assignment-filtered");
      });
      document.getElementById("unipa-assignment-filter-summary")?.remove();
      return;
    }
    if (!isAssignmentListPage()) return;
    const now = Date.now();

    candidates.forEach((item) => {
      const text = normalize(item.textContent);
      const submitted = /提出済|受付済|回答済|採点済|完了済/.test(text) && !/未提出/.test(text);
      const due = parseDue(text);
      const hidden = submitted || Boolean(due && due.getTime() < now);
      item.classList.toggle("unipa-assignment-filtered", hidden);
    });

    let summary = document.getElementById("unipa-assignment-filter-summary");
    const hiddenCount = candidates.filter((item) => item.classList.contains("unipa-assignment-filtered")).length;
    if (hiddenCount) {
      if (!summary) {
        summary = document.createElement("div");
        summary.id = "unipa-assignment-filter-summary";
        summary.dataset.unipaExtension = "true";
        const target = document.querySelector("#funcContent .searchArea, #funcContent form") || document.getElementById("funcContent");
        target?.prepend(summary);
      }
      summary.textContent = `期限切れ・提出済みの課題 ${hiddenCount}件を非表示にしています。`;
    } else {
      summary?.remove();
    }
  }

  function observeDocument() {
    if (!observer || !document.documentElement) return;
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class", "style", "hidden", "aria-hidden"]
    });
  }

  function applyNow() {
    if (!currentSettings || applying) return;
    applying = true;
    observer?.disconnect();
    try {
      captureFunctionHeader();
      applyLegacyDialogMarkerVisibility(currentSettings);
      applyProcessingTextVisibility(currentSettings);
      removeInvalidCharacterLimitDisplay();
      simplifyLoginPage(currentSettings);
      applyDeadlineTabVisibility(currentSettings);
      applyFeatureVisibility(currentSettings);
      applyHeaderActionVisibility(currentSettings);
      applyHeaderPersonalInfoVisibility(currentSettings);
      applyAssignmentSearchVisibility(currentSettings);
      applyMaterialsSearchVisibility(currentSettings);
      applyPortalConsolidation(currentSettings);
      applyPortalMainVisibility(currentSettings);
      applyPortalSubVisibility(currentSettings);
      repairDialogControls();
      repairChoiceControls();
      expandClassProfileAccordions(currentSettings);
      applyCourseColors(currentSettings);
      markCoursesWithAssignments(currentSettings).catch(() => null);
      injectMaterialBulkButton();
      applyHeaderLogoReplacement(currentSettings);
      filterAssignmentList(currentSettings);
      applyFunctionHeaderVisibility();
      ensureMaintenanceBanner();
    } finally {
      applying = false;
      observeDocument();
    }
  }

  function scheduleApply() {
    clearTimeout(timer);
    timer = setTimeout(applyNow, 120);
  }

  function startMaintenanceTimer() {
    if (maintenanceTimer) return;
    maintenanceTimer = setInterval(ensureMaintenanceBanner, 60000);
  }

  function stopMaintenanceTimer() {
    clearInterval(maintenanceTimer);
    maintenanceTimer = null;
  }

  function start(settings) {
    currentSettings = settings || currentSettings || {};
    installInteractionRepairs();
    startMaintenanceTimer();
    applyNow();
    if (!observer && document.documentElement) {
      observer = new MutationObserver(() => {
        if (!applying) scheduleApply();
      });
      observeDocument();
    }
  }

  function applySettings(settings) {
    currentSettings = settings || {};
    start(currentSettings);
  }

  function restoreOriginalUi() {
    clearTimeout(timer);
    timer = null;
    stopMaintenanceTimer();
    observer?.disconnect();

    document.querySelectorAll(`.${HIDDEN_CLASS}`).forEach((element) => {
      element.classList.remove(HIDDEN_CLASS);
      delete element.dataset.unipaHiddenReason;
    });
    document.querySelectorAll("[data-unipa-extension='true']").forEach((element) => element.remove());
    document.querySelectorAll(".unipa-dialog-close, .unipa-choice-control")
      .forEach((element) => element.classList.remove("unipa-dialog-close", "unipa-choice-control"));
    document.querySelectorAll(".unipa-portal-main-flattened")
      .forEach((element) => element.classList.remove("unipa-portal-main-flattened"));
    document.querySelectorAll("[data-unipa-busy-at]").forEach((element) => delete element.dataset.unipaBusyAt);

    const html = document.documentElement;
    [
      "unipa-login-centered", "unipa-no-sidebar", "unipa-dashboard-consolidated", "unipa-top-menu-hidden",
      "unipa-header-actions-hidden", "unipa-function-header-hidden"
    ].forEach((name) => html.classList.remove(name));
    delete html.dataset.unipaGuest;
    html.style.removeProperty("zoom");
  }

  function stop() {
    clearTimeout(timer);
    timer = null;
    clearTimeout(autoLoginTimer);
    autoLoginTimer = null;
    ssoObserver?.disconnect();
    ssoObserver = null;
    autoLoginFired = false;
    document.getElementById("unipa-auto-login-banner")?.remove();
    document.querySelectorAll("img[data-unipa-logo-replaced='true']").forEach((img) => restoreHeaderLogo(img));
    clearForeignCourseColors();
    stopMaintenanceTimer();
    observer?.disconnect();
    observer = null;
  }

  namespace.pageEnhancer = { applySettings, stop, restoreOriginalUi, auditTabWhitespace, auditHiddenElements };
  globalThis.UnipaExt = namespace;
})();
