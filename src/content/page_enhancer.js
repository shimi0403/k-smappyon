(function () {
  "use strict";

  const namespace = globalThis.UnipaExt || {};
  const { el, button, createSvgIcon } = namespace.utils;
  const HIDDEN_CLASS = "unipa-user-hidden";
  const TOP_MENU_RULES = [
    { setting: "showTopMenuCommon", label: "共通" },
    { setting: "showTopMenuAcademic", label: "教務" },
    { setting: "showTopMenuRegistration", label: "履修関連" },
    { setting: "showTopMenuAttendance", label: "成績・出欠" },
    { setting: "showTopMenuCareer", label: "就職" }
  ];
  const TOP_MENU_QUICK_ITEMS = [
    {
      key: "timetable",
      label: "時間割",
      target: "学生時間割表",
      icon: ["M3 5h18v14H3z", "M3 10h18", "M9 5v14", "M15 5v14"]
    },
    {
      key: "grades",
      label: "成績",
      target: "成績照会",
      icon: ["M4 19h16", "M7 15v-5", "M12 15V7", "M17 15v-8"]
    },
    {
      key: "attendance",
      label: "出欠",
      target: "学生出欠状況確認",
      icon: ["M9 11l3 3 7-7", "M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9"]
    },
    {
      key: "syllabus",
      label: "シラバス",
      target: "シラバス照会",
      icon: ["M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21V5.5z", "M4 18.5A2.5 2.5 0 0 1 6.5 16H20"]
    }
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
  let shortcutPrefix = "";
  let shortcutPrefixTimer = null;
  let currentSettings = null;
  let listenersInstalled = false;
  let applying = false;

  const normalize = namespace.utils.normalizeText;

  const CONTROL_QUERY_SELECTOR = [
    "#funcHeader button", "#funcHeader a", "#menu a", "#menu button",
    "#funcContent button", "#funcContent a", "#funcContent input[type='button']", "#funcContent input[type='submit']", "#funcContent input[type='image']",
    "#portalCont button", "#portalCont a", "#funcLeftContent button", "#funcLeftContent a",
    ".funcBtnArea button", ".funcBtnArea a", ".funcBtnArea input[type='button']", ".funcBtnArea input[type='submit']", ".funcBtnArea input[type='image']",
    ".lessonBtnArea button", ".lessonBtnArea a", "[role='button'].ui-button",
    "#funcContent img, .funcBtnArea img, .lessonBtnArea img, #funcLeftContent img"
  ].join(",");

  function controlText(element) {
    const nested = element?.querySelector?.(".ui-button-text, .ui-menuitem-text, .unipa-weblearning-label, .unipa-lesson-btn-label")?.textContent;
    const imgAlt = element?.tagName === "IMG"
      ? (element.getAttribute("alt") || "")
      : Array.from(element?.querySelectorAll?.("img") || []).map((img) => img.getAttribute("alt") || "").join(" ");
    return normalize(
      nested ||
      element?.value || element?.textContent || element?.title || element?.alt ||
      element?.getAttribute?.("aria-label") || imgAlt
    );
  }

  function snapshotControls() {
    const entries = [];
    const seen = new Set();
    document.querySelectorAll(CONTROL_QUERY_SELECTOR).forEach((element) => {
      if (seen.has(element)) return;
      seen.add(element);
      // 値は "true" / "shortcut-tab" 等が混在するため値指定せず自前UIを排除する。
      if (element.closest?.("[data-unipa-extension], #unipa-learning-dashboard")) return;
      entries.push({ element, text: controlText(element) });
    });
    return entries;
  }

  function controlsByLabels(labels, pool = null) {
    const targetLabels = labels.map(normalize);
    const source = pool || snapshotControls();
    return source
      .filter(({ text }) => targetLabels.some((label) => text === label || text.startsWith(label)))
      .map(({ element }) => element);
  }

  function visibilityTarget(control) {
    const actionable = control?.matches?.("img") ? (control.closest("a, button") || control) : control;
    if (!actionable) return control;
    if (actionable.matches("#menu a, #menu button")) return actionable.closest("li") || actionable;
    const item = actionable.closest("li");
    if (item) {
      const siblings = Array.from(item.querySelectorAll("a, button, input[type='button'], input[type='submit'], input[type='image']"))
        .filter((element) => !element.closest("[data-unipa-extension]"));
      if (siblings.length <= 1) return item;
    }
    return actionable;
  }

  function classProfileControlsByLabels(labels, pool = null, isClassProfile = null) {
    const onProfile = isClassProfile ?? namespace.courseColoring.isClassProfilePage();
    if (onProfile) return controlsByLabels(labels, pool);
    return controlsByLabels(labels, pool).filter((control) => Boolean(control.closest(
      "#funcHeader, #funcLeftContent, .funcBtnArea, .lessonBtnArea, .cpTopArea, .jugyoListArea"
    )));
  }

  function setHidden(element, hidden, reason) {
    if (!element) return;
    element.classList.toggle(HIDDEN_CLASS, hidden);
    if (hidden) element.dataset.unipaHiddenReason = reason || "setting";
    else delete element.dataset.unipaHiddenReason;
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
  // SSO失敗でloginへ戻ると新しい実行が毎回250msで再発火し、login⇔SSOの
  // 勝手な往復が続く (手動操作不能になる)。sessionStorageで連続回数を計数し、
  // 2回目以降は待つ。正常ログイン (login以外の画面) でリセット。
  const AUTO_LOGIN_LOOP_KEY = "unipa.auto-login.redirect-count";
  const AUTO_LOGIN_LOOP_MAX = 1;
  let autoLoginUserTouched = false;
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

  function readRedirectCount() {
    try {
      return Number(sessionStorage.getItem(AUTO_LOGIN_LOOP_KEY)) || 0;
    } catch (_error) {
      return 0;
    }
  }

  function bumpRedirectCount() {
    try {
      sessionStorage.setItem(AUTO_LOGIN_LOOP_KEY, String(readRedirectCount() + 1));
    } catch (_error) { /* ignore */ }
  }

  // login以外の画面に到達したら連続カウントを戻す。呼び出しはenhance先頭から。
  function resetRedirectCountIfLoggedIn() {
    try {
      if (!sessionStorage.getItem(AUTO_LOGIN_LOOP_KEY)) return;
      sessionStorage.removeItem(AUTO_LOGIN_LOOP_KEY);
      namespace.utils.debugLog?.("login", "自動ログイン連続カウント解除", {});
    } catch (_error) { /* ignore */ }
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
    if (readRedirectCount() >= AUTO_LOGIN_LOOP_MAX) {
      debug("待機", { reason: "連続リダイレクト上限" });
      return;
    }
    if (hasLoginError()) {
      debug("待機", { reason: "ログインエラー検出" });
      return;
    }
    markAutoLoginClicked();
    debug("実行", { href: String(pc.href || "").slice(0, 80), round: readRedirectCount() + 1 });
    showAutoLoginBanner();
    clearTimeout(autoLoginTimer);
    autoLoginTimer = setTimeout(() => {
      // 待機中にユーザーがどこかを触ったら発火しない (手動クリックとの二重GET防止)。
      if (autoLoginUserTouched) {
        document.getElementById("unipa-auto-login-banner")?.remove();
        debug("中止", { reason: "待機中のユーザー操作" });
        return;
      }
      document.getElementById("unipa-auto-login-banner")?.remove();
      bumpRedirectCount();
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

  const SESSION_TIMEOUT_RETURN_DELAY_MS = 900;
  const SESSION_TIMEOUT_COOLDOWN_MS = 60 * 1000;
  const SESSION_TIMEOUT_LOOP_KEY = "unipa.session-timeout.return-state";
  const SESSION_TIMEOUT_BANNER_ID = "unipa-session-timeout-banner";
  const DEFAULT_LOGIN_ENTRY_PATH = "/uprx/up/pk/pky001/Pky00101.xhtml";
  let sessionReturnTimer = null;
  let sessionReturnFired = false;
  let sessionReturnUserTouched = false;
  let sessionReturnTouchBound = false;

  function hasLoggedInNavShell(doc = document) {
    if (!doc?.getElementById) return false;
    return Boolean(
      doc.getElementById("menuForm") ||
      doc.getElementById("mainMenu") ||
      doc.getElementById("portalDate") ||
      doc.getElementById("portalSupport") ||
      doc.getElementById("portalCont")
    );
  }

  function isLoginEntryPathname(pathname) {
    const clean = String(pathname || "").toLowerCase();
    return /\/up\/pk\/pky(?:001|501)\/(?:pky(?:001|501)01\.xhtml)?$/i.test(clean);
  }

  function detectSessionTimeoutErrorPage(doc = document, loc = location) {
    if (!doc) return false;
    if (doc.getElementById?.("loginForm")) return false;
    try {
      if (new URLSearchParams(loc?.search || "").has("guestlogin")) return false;
    } catch (_error) {}
    if (isLoginEntryPathname(loc?.pathname)) return false;

    const titleText = normalize(doc.title || "");
    const bodyText = normalize(doc.body?.innerText || doc.body?.textContent || "");
    const fullText = `${titleText} ${bodyText}`;
    if (/システム停止中|サービス停止中|定期メンテナンス中|2:00[〜～~-]5:00\s*はサービス停止/.test(fullText)) {
      return false;
    }

    const hasNav = hasLoggedInNavShell(doc);
    const errFormText = normalize(doc.getElementById?.("errForm")?.innerText || doc.getElementById?.("errForm")?.textContent || "");
    const isErrorTitle = /error\s*page|エラーページ|システムエラー|セッションエラー/i.test(titleText);
    const isErrorShell = isErrorTitle || !hasNav;
    const targetText = errFormText || (isErrorShell ? bodyText : "");
    if (!targetText) return false;

    // 複数タブ競合エラーは元タブのセッションを壊さないため自動復帰対象外とする
    if (/別の画面で操作|他の画面で操作|別画面で操作/.test(targetText)) return false;

    const hasSessionWord = /セッション.{0,16}(?:切れ|タイムアウト|無効|有効期限|終了)|タイムアウト(?:しました|となり|が発生)|長時間.{0,20}(?:操作|放置)|一定時間.{0,20}(?:操作|放置)/.test(targetText);
    const hasReloginPrompt = /(?:再度|もう一度|改めて|はじめから|最初から)?ログイン(?:し直|しなお|をやり直|を行って|して(?:くだ|下さ|いただ))|再ログイン/.test(targetText);
    return hasSessionWord || (isErrorShell && hasReloginPrompt);
  }

  function resolveLoginReturnUrl(doc = document, loc = location) {
    const origin = loc?.origin && /^https?:/i.test(loc.origin)
      ? loc.origin
      : "https://ksmapy.kokugakuin.ac.jp";
    const anchors = Array.from(doc?.querySelectorAll?.("a[href]") || []);
    for (const anchor of anchors) {
      const rawHref = anchor.getAttribute?.("href") || anchor.href || "";
      if (!rawHref || rawHref.startsWith("#") || /^javascript:/i.test(rawHref)) continue;
      try {
        const parsed = new URL(rawHref, `${origin}/`);
        if (parsed.origin !== origin) continue;
        if (/MobileShibbolethAuthServlet/i.test(parsed.pathname)) continue;
        if (isLoginEntryPathname(parsed.pathname) || /\/ShibbolethAuthServlet(?:$|\/)/i.test(parsed.pathname)) {
          return parsed.href;
        }
      } catch (_error) {}
    }
    return `${origin}${DEFAULT_LOGIN_ENTRY_PATH}`;
  }

  function readSessionReturnState() {
    try {
      const parsed = JSON.parse(sessionStorage.getItem(SESSION_TIMEOUT_LOOP_KEY) || "null");
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch (_error) {
      return null;
    }
  }

  function writeSessionReturnState(now = Date.now()) {
    try {
      sessionStorage.setItem(SESSION_TIMEOUT_LOOP_KEY, JSON.stringify({ lastAt: now }));
    } catch (_error) {}
  }

  function resetSessionReturnCooldown() {
    try {
      if (sessionStorage.getItem(SESSION_TIMEOUT_LOOP_KEY)) {
        sessionStorage.removeItem(SESSION_TIMEOUT_LOOP_KEY);
      }
    } catch (_error) {}
  }

  function showSessionTimeoutBanner(targetUrl, { suppressed = false } = {}) {
    if (document.getElementById(SESSION_TIMEOUT_BANNER_ID)) return;
    const banner = document.createElement("div");
    banner.id = SESSION_TIMEOUT_BANNER_ID;
    banner.dataset.unipaExtension = "true";
    banner.setAttribute("role", "status");
    const text = document.createElement("span");
    text.textContent = suppressed
      ? "セッション切れエラーが続いたため自動復帰を停止しました"
      : "セッション切れのためログイン画面へ戻ります…";
    const goNow = document.createElement("button");
    goNow.type = "button";
    goNow.className = "unipa-session-timeout-now";
    goNow.textContent = "ログイン画面へ戻る";
    goNow.addEventListener("click", () => {
      clearTimeout(sessionReturnTimer);
      writeSessionReturnState();
      try { location.replace(targetUrl); } catch (_error) { location.assign(targetUrl); }
    });
    banner.append(text, goNow);
    if (!suppressed) {
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.className = "unipa-session-timeout-cancel";
      cancel.textContent = "キャンセル";
      cancel.addEventListener("click", () => {
        clearTimeout(sessionReturnTimer);
        sessionReturnTimer = null;
        banner.remove();
        namespace.utils.debugLog?.("login", "セッション切れ自動復帰中止", { reason: "ユーザー操作" });
      });
      banner.append(cancel);
    }
    document.body?.prepend(banner);
  }

  function maybeReturnToLoginOnSessionTimeout(settings) {
    if (settings?.extensionEnabled === false || settings?.autoReturnOnSessionTimeoutEnabled === false) return;
    if (!detectSessionTimeoutErrorPage(document, location)) return;
    if (sessionReturnFired) return;
    sessionReturnFired = true;

    const targetUrl = resolveLoginReturnUrl(document, location);
    const prev = readSessionReturnState();
    const inCooldown = Boolean(prev?.lastAt && Date.now() - Number(prev.lastAt) < SESSION_TIMEOUT_COOLDOWN_MS);
    if (inCooldown) {
      namespace.utils.debugLog?.("login", "セッション切れ自動復帰抑止", { reason: "クールダウン中" });
      showSessionTimeoutBanner(targetUrl, { suppressed: true });
      return;
    }

    if (!sessionReturnUserTouched && !sessionReturnTouchBound) {
      sessionReturnTouchBound = true;
      const markTouched = () => { sessionReturnUserTouched = true; };
      document.addEventListener("pointerdown", markTouched, { capture: true, once: true });
      document.addEventListener("keydown", markTouched, { capture: true, once: true });
    }

    namespace.utils.debugLog?.("login", "セッション切れ自動復帰予約", { targetUrl });
    showSessionTimeoutBanner(targetUrl, { suppressed: false });
    clearTimeout(sessionReturnTimer);
    sessionReturnTimer = setTimeout(() => {
      if (sessionReturnUserTouched) {
        document.getElementById(SESSION_TIMEOUT_BANNER_ID)?.remove();
        namespace.utils.debugLog?.("login", "セッション切れ自動復帰中止", { reason: "待機中のユーザー操作" });
        return;
      }
      writeSessionReturnState();
      try {
        location.replace(targetUrl);
      } catch (_error) {
        location.assign(targetUrl);
      }
    }, SESSION_TIMEOUT_RETURN_DELAY_MS);
  }

  let autoLoginTouchBound = false;

  function triggerAutoLogin(settings) {
    const route = namespace.pageContext?.detectPageType?.() || document.documentElement.dataset.unipaPage;
    if (route !== "login") {
      resetRedirectCountIfLoggedIn();
      return;
    }
    if (!autoLoginUserTouched && !autoLoginTouchBound) {
      autoLoginTouchBound = true;
      const markTouched = () => { autoLoginUserTouched = true; };
      document.addEventListener("pointerdown", markTouched, { capture: true, once: true });
      document.addEventListener("keydown", markTouched, { capture: true, once: true });
    }
    maybeAutoLoginClick(settings, findAuthLinks().pc);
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

  function applyMonthTabVisibility(settings) {
    const hide = settings.hideMonthScheduleTabEnabled === true;
    const selector = namespace.selectors?.DOM?.portalContTabLink || "#portalCont > .ui-tabs > .ui-tabs-nav a, #portalCont .ui-tabs-nav a";
    document.querySelectorAll(selector).forEach((anchor) => {
      if (normalize(anchor.textContent) !== "月表示") return;
      const tab = anchor.closest("li");
      if (hide && tab && (tab.classList.contains("ui-state-active") || tab.classList.contains("ui-tabs-selected") || tab.getAttribute("aria-selected") === "true")) {
        const nav = tab.closest(".ui-tabs-nav");
        const dayAnchor = Array.from(nav?.querySelectorAll("a") || []).find((a) => normalize(a.textContent) === "日表示");
        dayAnchor?.click?.();
      }
      setHidden(tab, hide, "month-schedule-tab");
      let target = null;
      try {
        const hash = new URL(anchor.href, location.href).hash;
        if (hash) target = document.getElementById(decodeURIComponent(hash.slice(1)));
      } catch (_error) {}
      setHidden(target, hide, "month-schedule-tab");
    });
  }

  // 公式ホームのタブ列の直行ボタンから遷移する。
  function runShortcutTab(entry) {
    namespace.utils.debugLog?.("nav", "shortcut-tab click", { target: entry.target });
    namespace.pageContext?.activateRoute?.(entry.target)?.then?.((result) => {
      namespace.utils.debugLog?.("nav", "shortcut-tab activateRoute結果", { target: entry.target, result });
    })?.catch?.(() => null);
  }

  const PORTAL_NAV_SHORTCUT_PATHS = {
    bulletin: ["M3 11l12-5v12L3 13v-2z", "M15 8a4 4 0 0 1 0 8", "M6 14l1.5 5h2L8 14"],
    profile: ["M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21V5.5z", "M4 18.5A2.5 2.5 0 0 1 6.5 16H20"],
    questionnaires: ["M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z", "M8 10h8", "M8 14h5"]
  };

  function createPortalNavJumpItem(entry, modelLi, modelAnchor) {
    const li = el("li", `${modelLi?.className || "ui-state-default ui-corner-top"} unipa-portal-nav-shortcut is-modern`);
    li.classList.remove("ui-tabs-selected", "ui-state-active", "ui-state-hover", "ui-state-focus");
    li.id = entry.id;
    li.dataset.unipaExtension = "portal-nav-shortcut";
    li.dataset.unipaShortcutTarget = entry.target;
    const anchor = el("a", `${modelAnchor?.className || ""} unipa-portal-nav-shortcut__link`.trim());
    anchor.href = `#${entry.id}`;
    anchor.classList.remove("ui-state-active", "ui-state-hover");
    anchor.title = entry.description || `${entry.label}を開きます`;
    const paths = PORTAL_NAV_SHORTCUT_PATHS[entry.target] || PORTAL_NAV_SHORTCUT_PATHS.profile;
    const iconSvg = createSvgIcon(paths, { className: "unipa-portal-nav-shortcut__icon", size: 14, strokeWidth: 2 });
    anchor.append(...(iconSvg ? [iconSvg] : []), document.createTextNode(entry.label));
    anchor.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      runShortcutTab(entry);
    });
    li.append(anchor);
    return li;
  }

  // 重要などのタブ一覧:「非表示」タブの横に「掲示」「クラスプロファイル」「アンケート」直行ボタンを配置する。
  function applyOfficialShortcutTabs(settings) {
    const route = namespace.pageContext?.detectPageType?.() || document.documentElement.dataset.unipaPage || "";
    const tabsRoot = document.querySelector("#portalSupport .ui-tabs");
    const nav = tabsRoot?.querySelector(":scope > ul.ui-tabs-nav, ul.ui-tabs-nav");
    const removePortalNavButtons = () => {
      document.querySelectorAll('#portalSupport li[data-unipa-extension="portal-nav-shortcut"]').forEach((element) => element.remove());
    };
    if (route !== "portal" || !tabsRoot || !nav || settings?.extensionEnabled === false) {
      removePortalNavButtons();
      return;
    }

    const modelLi = nav.querySelector("li:not([data-unipa-extension])") || nav.querySelector("li");
    const modelAnchor = modelLi?.querySelector("a");

    const navButtons = [
      { id: "unipa-portal-shortcut-bulletin", label: "掲示", description: "掲示板を開きます", target: "bulletin" },
      { id: "unipa-portal-shortcut-profile", label: "クラスプロファイル", description: "クラスプロファイルを開きます", target: "profile" },
      { id: "unipa-portal-shortcut-questionnaires", label: "アンケート", description: "アンケート回答一覧を開きます", target: "questionnaires" }
    ];
    const hiddenTabLi = document.getElementById("unipa-ext-tab-hidden-li")
      || document.getElementById("unipa-ext-tab-submitted-li")
      || Array.from(nav.children || []).filter((node) => !node.dataset?.unipaExtension).pop()
      || null;

    const existingNodes = navButtons.map((entry) => document.getElementById(entry.id)).filter((node) => node && nav.contains(node));
    const hasIcons = existingNodes.length === navButtons.length
      && existingNodes.every((node) => Boolean(node.querySelector(".unipa-portal-nav-shortcut__icon")));
    const afterHiddenOrderOk = hasIcons && (() => {
      const children = Array.from(nav.children || []);
      const anchorIdx = hiddenTabLi ? children.indexOf(hiddenTabLi) : -1;
      const indices = existingNodes.map((node) => children.indexOf(node));
      return indices[0] > anchorIdx && indices.every((idx, i) => i === 0 || idx === indices[i - 1] + 1);
    })();

    if (!afterHiddenOrderOk) {
      const nodesToPlace = hasIcons
        ? existingNodes
        : (() => {
            removePortalNavButtons();
            return navButtons.map((entry) => createPortalNavJumpItem(entry, modelLi, modelAnchor));
          })();
      let anchorRef = hiddenTabLi;
      nodesToPlace.forEach((jumpLi) => {
        if (anchorRef && nav.contains(anchorRef) && typeof anchorRef.insertAdjacentElement === "function") {
          anchorRef.insertAdjacentElement("afterend", jumpLi);
        } else {
          nav.append(jumpLi);
        }
        anchorRef = jumpLi;
      });
    }
  }

  function restoreTopMenuEnhancement() {
    delete document.documentElement.dataset.unipaTopMenuRefine;
    document.getElementById("unipa-top-menu-shortcuts")?.remove();
    document.querySelectorAll(".unipa-menu-redundant-header").forEach((node) => node.classList.remove("unipa-menu-redundant-header"));
    document.querySelectorAll(".unipa-menu-single-col").forEach((node) => node.classList.remove("unipa-menu-single-col"));
  }

  function findOfficialTopMenuLink(targetLabel) {
    const linkSelector = namespace.selectors?.DOM?.topMenuItemLink || "#menu .ui-menu-child a.ui-menuitem-link";
    const expected = normalize(targetLabel);
    return Array.from(document.querySelectorAll(linkSelector)).find((anchor) => {
      if (anchor.closest?.("[data-unipa-extension]")) return false;
      const text = normalize(anchor.querySelector(".ui-menuitem-text")?.textContent || anchor.textContent);
      return text === expected;
    }) || null;
  }

  function applyTopMenuEnhancement(settings) {
    const dom = namespace.selectors?.DOM || {};
    const menubar = document.querySelector(dom.topMenuMenubar || "#menu .ui-menubar");
    const enabled = settings?.extensionEnabled !== false
      && settings?.showTopMenuContainer !== false
      && settings?.topMenuRefineEnabled !== false
      && Boolean(menubar);

    if (!enabled) {
      restoreTopMenuEnhancement();
      return;
    }

    document.documentElement.dataset.unipaTopMenuRefine = "true";

    const childLists = document.querySelectorAll(dom.topMenuChildList || "#menu .ui-menu-child td > ul.ui-menu-list");
    childLists.forEach((list) => {
      const items = Array.from(list.querySelectorAll(":scope > li.ui-menuitem"));
      const header = list.querySelector(":scope > li.ui-widget-header");
      const parentLi = list.closest("li.ui-menu-parent");
      const parentLabel = normalize(parentLi?.querySelector(":scope > a .ui-menuitem-text")?.textContent);
      const headerText = normalize(header?.textContent);
      const isSingle = items.length <= 1;
      const isRedundant = Boolean(header) && (isSingle || (parentLabel && headerText === parentLabel));
      if (header) header.classList.toggle("unipa-menu-redundant-header", isRedundant);
      const cell = list.closest("td");
      if (cell) cell.classList.toggle("unipa-menu-single-col", isSingle);
    });

    const linkSelector = dom.topMenuItemLink || "#menu .ui-menu-child a.ui-menuitem-link";
    const menuLabelSet = new Set(
      Array.from(document.querySelectorAll(linkSelector))
        .filter((anchor) => !anchor.closest?.("[data-unipa-extension]"))
        .map((anchor) => normalize(anchor.querySelector(".ui-menuitem-text")?.textContent || anchor.textContent))
        .filter(Boolean)
    );
    const available = TOP_MENU_QUICK_ITEMS.filter((entry) => menuLabelSet.has(normalize(entry.target)));
    const existing = document.getElementById("unipa-top-menu-shortcuts");
    if (!available.length) {
      existing?.remove();
      return;
    }
    const sig = available.map((entry) => entry.key).join(",");
    if (existing && existing.parentElement === menubar && existing.dataset.unipaShortcutSig === sig) {
      return;
    }
    existing?.remove();

    const bar = el("div", "unipa-top-menu-shortcuts");
    bar.id = "unipa-top-menu-shortcuts";
    bar.dataset.unipaExtension = "top-menu-shortcuts";
    bar.dataset.unipaShortcutSig = sig;
    bar.setAttribute("role", "group");
    bar.setAttribute("aria-label", "よく使うメニュー");

    available.forEach((entry) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "unipa-top-menu-chip";
      chip.dataset.unipaTopShortcut = entry.key;
      chip.title = `${entry.target}を開く`;
      const iconSvg = createSvgIcon(entry.icon, {
        className: "unipa-top-menu-chip__icon",
        size: 13,
        strokeWidth: 2
      });
      if (iconSvg) chip.append(iconSvg);
      const span = document.createElement("span");
      span.textContent = entry.label;
      chip.append(span);
      chip.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        const targetAnchor = findOfficialTopMenuLink(entry.target);
        targetAnchor?.click?.();
      });
      bar.append(chip);
    });

    menubar.append(bar);
  }

  function applyTopMenuVisibility(settings) {
    const dom = namespace.selectors?.DOM || {};
    const menuContainer = document.querySelector(dom.topMenuContainer || "#mainMenu");
    const containerVisible = settings.showTopMenuContainer !== false;
    setHidden(menuContainer, !containerVisible, "top-menu-container");
    document.documentElement.classList.toggle("unipa-top-menu-hidden", !containerVisible);
    if (!containerVisible) {
      restoreTopMenuEnhancement();
      return;
    }

    const items = Array.from(document.querySelectorAll(dom.topMenuParentItem || "#menu .ui-menubar > .ui-menu-list > li"));
    items.forEach((item) => {
      const label = normalize(item.querySelector(":scope > a .ui-menuitem-text")?.textContent);
      const rule = TOP_MENU_RULES.find((candidate) => candidate.label === label);
      if (!rule) return;
      setHidden(item, settings[rule.setting] === false, rule.setting);
    });
    applyTopMenuEnhancement(settings);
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

  // フッター（ページ下部のフッター領域）を隠す。全ページ共通。
  function applyFooterVisibility(settings) {
    const hide = settings.hideFooterEnabled === true;
    document.querySelectorAll(".footerArea, #footer, footer")
      .forEach((element) => setHidden(element, hide, "footer"));
  }

  // サブポータル（インフォメーション・リンク）を隠す。ホームページでのみ適用し、
  // 他のページでは以前隠した分を戻す。
  // 「サブポータルの削除」だけで決まる (統合トグルとは独立)。
  function applyPortalSubVisibility(settings) {
    const route = namespace.pageContext?.detectPageType?.() || document.documentElement.dataset.unipaPage || "";
    if (route !== "portal") {
      restoreHiddenByReason("portal-sub");
      return;
    }
    const hide = settings.portalCleanupEnabled === true;
    document.querySelectorAll(".portalSub")
      .forEach((element) => setHidden(element, hide, "portal-sub"));
  }

  function restoreHiddenByReason(reason) {
    document.querySelectorAll(`[data-unipa-hidden-reason="${reason}"]`).forEach((element) => setHidden(element, false, reason));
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
    const pool = snapshotControls();
    const onProfile = namespace.courseColoring.isClassProfilePage();
    FEATURE_RULES.forEach((rule) => {
      const visible = settings[rule.setting] !== false;
      classProfileControlsByLabels(rule.labels, pool, onProfile).forEach((control) => setHidden(visibilityTarget(control), !visible, rule.setting));
    });

    const scheduleVisible = settings.showMyScheduleAdd !== false;
    document.querySelectorAll(".myscheduleArea").forEach((element) => setHidden(element, !scheduleVisible, "my-schedule"));
    controlsByLabels(["マイスケジュール追加"], pool).forEach((control) => setHidden(visibilityTarget(control), !scheduleVisible, "my-schedule"));

    const memoVisible = settings.showLessonMemo !== false;
    memoRelatedNodes().forEach((element) => setHidden(element, !memoVisible, "lesson-memo"));
    controlsByLabels(["メモ", "メモ登録", "授業メモ"], pool).forEach((control) => setHidden(visibilityTarget(control), !memoVisible, "lesson-memo"));

    applyTopMenuVisibility(settings);
  }


  function applyPortalMainVisibility(settings) {
    const flattened = settings.portalCleanupEnabled === true;
    document.querySelectorAll("#portalCont .ui-panel.ui-widget.ui-widget-content.ui-corner-all.portalMain, #mainWrapBottomPortal .ui-panel.ui-widget.ui-widget-content.ui-corner-all.portalMain")
      .forEach((element) => element.classList.toggle("unipa-portal-main-flattened", flattened));
  }

  function clearForeignCourseColors() {
    namespace.courseColoring?.clearForeignCourseColors?.();
  }

  function applyCourseColors(settings) {
    namespace.courseColoring?.apply?.(settings);
  }

  function applyHeaderLogoReplacement(settings) {
    namespace.headerLogo?.apply?.(settings);
  }

  function restoreHeaderLogo(img) {
    namespace.headerLogo?.restore?.(img);
  }

  // 右上の操作ボタンの隣にk-smappyon設定ボタンを同じUIで置く。
  // 公式と同形の li > a.headerBtn (画像2状態+見出し) で作る。
  function applyKsmappyonSettingsButton(settings) {
    namespace.headerButton?.apply?.(settings);
  }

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
    document.querySelectorAll("[data-unipa-cp-pending]").forEach((element) => delete element.dataset.unipaCpPending);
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
    const debug = (message, extra) => namespace.utils.debugLog?.("course-mark", message, extra);
    if (settings.profileCountBadgeEnabled === false || !namespace.courseColoring.isClassProfilePage()) {
      clearCourseFlags();
      return;
    }
    if (Date.now() - assignmentMarkAt < 5000) return;
    assignmentMarkRunning = true;
    try {
      const keys = namespace.constants.storageKeys;
      const result = await namespace.storage.read([keys.deadlineEntries, keys.submittedCache, keys.questionnaireEntries, keys.questionnaireCourseMap, keys.courseServerCounts]);
      const assignmentCounts = new Map();
      const submittedCache = result[keys.submittedCache] || {};
      {
        const entries = namespace.utils.normalizeStoredList(result[keys.deadlineEntries]);
        entries.forEach((item) => {
          if (!item?.lessonName) return;
          if (item.status === "upcoming" || namespace.dataProcessor?.isPreOpenTask?.(item)) return;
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
      {
        const rawEntries = namespace.utils.normalizeStoredList(result[keys.questionnaireEntries]);
        const courseMap = { ...(result[keys.questionnaireCourseMap] || {}) };
        const entries = namespace.dataProcessor?.deduplicateQuestionnaires?.(rawEntries, courseMap) || rawEntries;
        entries.forEach((item) => {
          if (!["unanswered", "in_progress"].includes(item?.status)) return;
          // 提出済み (ID一致 or 同題名) は除外。回答後の残留badge防止 (Bの記録が前提)。
          if (namespace.dataProcessor?.isSubmitted?.(item, submittedCache)) return;
          // 学生向け・期限切れは科目badge対象外 (回答不能または科目無関係)
          if (namespace.scanner?.isStudentTargeted?.(item) || item?.studentTargeted) return;
          if (namespace.dataProcessor?.isExpired?.(item)) return;
          const mapped = namespace.utils?.resolveCourseLabel?.(
            courseMap[item.id],
            item.studentTargeted ? "" : item.lessonName
          ) ?? courseMap[item.id] ?? "";
          const key = normalizeCourseKey(mapped || item.title);
          if (!key) return;
          questionnaireCounts.set(key, (questionnaireCounts.get(key) || 0) + 1);
        });
      }
      assignmentMarkAt = Date.now();
      debug("集計", { assignmentKeys: assignmentCounts.size, questionnaireKeys: questionnaireCounts.size });
      debug("集計内訳", {
        assignments: Array.from(assignmentCounts.keys()).slice(0, 20),
        questionnaires: Array.from(questionnaireCounts.keys()).slice(0, 20)
      });
      if (!assignmentCounts.size && !questionnaireCounts.size) {
        debug("データ無し", { reason: "未提出課題・未回答アンケートの取得データが空です。課題画面とアンケート一覧を一度開いてください。" });
      }
      // 公式残り件数との突合。不一致は×1類の誤表示検証材料として記録する（表示は変えない）。
      {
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
      const processed = new Set();
      const nextBadgeCache = {};
      const handleHost = (host, nameEl, key) => {
        if (!host || !nameEl || processed.has(nameEl)) return;
        processed.add(nameEl);
        if (host.closest("[data-unipa-extension='true']")) return;
        const rowTarget = (host.classList?.contains("ui-panel-content") ? nameEl : host);
        const assignmentCount = matchCount(assignmentCounts, key);
        const questionnaireCount = matchCount(questionnaireCounts, key);
        // 課題バッジは未回答アンケートを含む合計件数で表示する。
        // 課題あり時は赤、課題なし時は黄で示す。
        const combinedCount = assignmentCount + questionnaireCount;
        // 廃止した旧バッジの残骸除去
        nameEl.querySelectorAll(".unipa-assignment-flag, .unipa-questionnaire-flag").forEach((element) => element.remove());
        // 未対応が何も無い科目は件数0で示す（データ自体が空の場合は付けない）
        const isClear = assignmentCount === 0 && questionnaireCount === 0 && hasPendingData;
        if (combinedCount > 0) {
          syncCourseFlag(nameEl, nameEl, "unipa-clear-flag", "unipaClearMark", 0, "");
          const flagClass = assignmentCount > 0 ? "unipa-count-flag" : "unipa-count-sub-flag";
          const otherClass = assignmentCount > 0 ? "unipa-count-sub-flag" : "unipa-count-flag";
          nameEl.querySelectorAll(`.${otherClass}`).forEach((element) => element.remove());
          const labelText = `×${combinedCount}`;
          syncCourseFlag(nameEl, nameEl, flagClass, "unipaCountMark", 1, labelText);
          const pending = assignmentCount > 0 ? "assignment" : "questionnaire";
          rowTarget.dataset.unipaCpPending = pending;
          if (key) nextBadgeCache[key] = { flagClass, pending, text: labelText };
        } else if (isClear) {
          // 件数が0に戻った科目に前回の「×N」を残さない。
          nameEl.querySelectorAll(".unipa-count-flag, .unipa-count-sub-flag").forEach((element) => element.remove());
          delete nameEl.dataset.unipaCountMark;
          syncCourseFlag(nameEl, nameEl, "unipa-clear-flag", "unipaClearMark", 1, "0");
          rowTarget.dataset.unipaCpPending = "clear";
          if (key) nextBadgeCache[key] = { flagClass: "unipa-clear-flag", pending: "clear", text: "0" };
        } else {
          syncCourseFlag(nameEl, nameEl, "unipa-clear-flag", "unipaClearMark", 0, "");
          delete rowTarget.dataset.unipaCpPending;
        }
      };
      // 方式0:公式の科目リンクを直接評価（曜日パネル内の科目リンク等）。
      // 曜日コンテナ自体は科目ではないため、リンク単位で目印を付ける。
      document.querySelectorAll("a.ctrl-globalFixed").forEach((link) => {
        if (link.closest("[data-unipa-extension='true']")) return;
        const host = link.closest(".unipa-cp-course-row, div.ui-outputpanel, li, td") || link;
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
      namespace.earlyUx?.writeClassProfileBadgeCache?.(nextBadgeCache);
    } catch (_error) {
      // 読み取り失敗時は表示だけ据え置く
    } finally {
      assignmentMarkRunning = false;
    }
  }

  // javascript: href付き要素のclick()はCSP違反ログを出すため、
  // 発火中だけhrefを外して既定動作の遷移を抑止する (紐付きハンドラは通常通り実行される)
  const clickWithoutJavascriptNav = namespace.utils.safeClick;

  const expandDebug = (message, extra) => namespace.utils.debugLog?.("expand", message, extra);

  // 展開clickの成否を350ms後に検証する。失敗時は印を消して次回再試行 (最大3回)。
  // 1回切りだと不発のまま「開かない」になる。
  function scheduleExpandCheck(markEl, isOpen, label) {
    const tries = Number(markEl.dataset.unipaExpandTries || 0) + 1;
    markEl.dataset.unipaExpandTries = String(tries);
    if (tries > 3) {
      expandDebug("giveup", { label, tries });
      return;
    }
    window.setTimeout(() => {
      let open = false;
      try { open = Boolean(isOpen()); } catch (_error) {}
      if (!open) {
        try { delete markEl.dataset.unipaExpanded; } catch (_error) {}
        expandDebug("retry-expand", { label, tries });
        try { scheduleApply(); } catch (_error) {}
      }
    }, 350);
  }

  function accordionContent(header) {
    const direct = header.nextElementSibling;
    if (direct?.classList.contains("ui-accordion-content")) return direct;
    return header.closest(".ui-accordion")?.querySelector(":scope > .ui-accordion-content") || null;
  }

  function instantRevealPanelContent(content) {
    if (!content) return;
    content.style.transition = "none";
    content.style.animation = "none";
    content.style.display = "block";
    content.style.height = "auto";
    content.style.overflow = "visible";
    content.hidden = false;
    content.setAttribute?.("aria-hidden", "false");
  }

  // 左パネルのアコーディオン (曜日ヘッダ) をアニメーションなしで展開する。
  function expandAccordionHeaders() {
    try {
      document.querySelectorAll(".ui-accordion-header:not([data-unipa-expanded='true'])").forEach((header) => {
        const label = normalize(header.textContent).slice(0, 24);
        const expanded = header.getAttribute("aria-expanded") === "true";
        const content = accordionContent(header);
        const hidden = content ? getComputedStyle(content).display === "none" : !expanded;
        if (!hidden) {
          header.dataset.unipaExpanded = "true";
          expandDebug("skip", { label, reason: "already-open" });
          return;
        }
        header.dataset.unipaExpanded = "true";
        if (content && (content.children.length > 0 || content.textContent.trim().length > 0)) {
          instantRevealPanelContent(content);
          header.setAttribute?.("aria-expanded", "true");
          header.classList?.add?.("ui-state-active");
          const icon = header.querySelector?.(".ui-icon");
          icon?.classList?.remove?.("ui-icon-triangle-1-e");
          icon?.classList?.add?.("ui-icon-triangle-1-s");
          expandDebug("expand", { label, kind: "accordion-instant" });
          return;
        }
        expandDebug("expand", { label, kind: "accordion" });
        clickWithoutJavascriptNav(header);
        scheduleExpandCheck(header, () => {
          const target = accordionContent(header);
          return target ? getComputedStyle(target).display !== "none" : header.getAttribute("aria-expanded") === "true";
        }, label);
      });
    } catch (error) {
      expandDebug("accordion-error", { message: error?.message || String(error) });
    }
  }

  // 左パネルの曜日パネル (yobiContArea) をアニメーションなしで展開する。
  function expandSidebarPanels() {
    try {
      document.querySelectorAll("#funcLeftContent .yobiContArea").forEach((panel) => {
        if (panel.dataset.unipaUserCollapsed === "true") return;
        const titlebar = panel.querySelector(":scope > .ui-panel-titlebar");
        const label = normalize((titlebar || panel).textContent).slice(0, 24);
        const toggler = panel.querySelector(":scope > .ui-panel-titlebar .ui-panel-titlebar-icon");
        const control = toggler || titlebar;
        if (!control) {
          expandDebug("skip", { label, reason: "no-toggler" });
          return;
        }
        const content = toggler ? sidebarPanelContent(toggler) : panel.querySelector(":scope > .ui-panel-content");
        const collapsedInput = panel.querySelector("input[id$='_collapsed']");
        const icon = toggler?.querySelector?.(".ui-icon");
        if (content && (content.children.length > 0 || content.textContent.trim().length > 0 || !toggler)) {
          const isHidden = content.style.display === "none" || getComputedStyle(content).display === "none";
          if (isHidden) instantRevealPanelContent(content);
          if (collapsedInput && collapsedInput.value !== "false") collapsedInput.value = "false";
          if (icon?.classList?.contains("ui-icon-plusthick")) {
            icon.classList.remove("ui-icon-plusthick");
            icon.classList.add("ui-icon-minusthick");
          }
          panel.dataset.unipaExpanded = "true";
          if (isHidden) expandDebug("expand", { label, kind: "yobi-instant" });
          return;
        }
        if (panel.dataset.unipaExpanded === "true") return;
        if (content && getComputedStyle(content).display !== "none") {
          panel.dataset.unipaExpanded = "true";
          expandDebug("skip", { label, reason: "already-open" });
          return;
        }
        panel.dataset.unipaExpanded = "true";
        expandDebug("expand", { label, kind: "yobi" });
        clickWithoutJavascriptNav(control);
        scheduleExpandCheck(panel, () => {
          const target = sidebarPanelContent(toggler);
          return target ? getComputedStyle(target).display !== "none" : true;
        }, label);
      });
    } catch (error) {
      expandDebug("yobi-error", { message: error?.message || String(error) });
    }
  }

  // 全曜日パネル (yobiContArea) と左パネル内アコーディオンが開き、科目リンク数が安定するまで待つ。
  // 返り値: { done, closed, open, links }。done=全展開済み且つリンク数が2回連続一致。
  function waitForExpansionStable() {
    return new Promise((resolve) => {
      const LIMIT = 32; // 250ms × 32 = 8秒
      let tries = 0;
      let lastClosed = -1;
      let lastLinks = -1;
      const probe = () => {
        tries += 1;
        let closed = 0;
        let open = 0;
        let links = 0;
        try {
          document.querySelectorAll("#funcLeftContent .yobiContArea").forEach((panel) => {
            const toggler = panel.querySelector(":scope > .ui-panel-titlebar .ui-panel-titlebar-icon");
            const content = toggler ? sidebarPanelContent(toggler) : panel.querySelector(":scope > .ui-panel-content");
            if (!toggler && !content) return;
            if (content ? getComputedStyle(content).display !== "none" : true) open += 1;
            else closed += 1;
          });
          document.querySelectorAll("#funcLeftContent .ui-accordion-header").forEach((header) => {
            const content = accordionContent(header);
            if (content ? getComputedStyle(content).display !== "none" : header.getAttribute("aria-expanded") === "true") open += 1;
            else closed += 1;
          });
          links = (namespace.scanner?.findCourseLinks?.() || []).length;
        } catch (_error) {}
        if (tries >= 2 && lastLinks === links && lastClosed === closed) {
          expandDebug("展開待ち完了", { done: closed === 0, closed, open, links, tries });
          resolve({ done: closed === 0, closed, open, links, tries });
          return;
        }
        lastClosed = closed;
        lastLinks = links;
        if (tries >= LIMIT) {
          expandDebug("展開待ちタイムアウト", { done: closed === 0, closed, open, links });
          resolve({ done: closed === 0, closed, open, links, tries });
          return;
        }
        window.setTimeout(probe, 250);
      };
      window.setTimeout(probe, 250);
    });
  }

  // force=trueは巡回からの明示呼出し。表示設定・wizard抑止を迂回し全展開する。
  // 展開→安定待ち→科目clickを直列化し、並行Ajaxによる操作無効を防ぐ。
  function expandClassProfileAccordions(settings, force = false) {
    if (!namespace.courseColoring.isClassProfilePage()) {
      return Promise.resolve({ done: false, reason: "not-profile" });
    }
    if (!force && settings.classProfileAutoExpandEnabled !== true) return;
    // 更新wizard動作中は展開しない。並行Ajaxが「別の画面で操作されました」を誘発する。
    // 巡回は非表示linkも取得できるため展開不要。
    // パネル描画前の初回burstに備えsessionStorage印も見る (storage判定はmainの起動順で間に合わないため)。
    let wizardActive = Boolean(document.getElementById("unipa-update-wizard"));
    if (!wizardActive && !force) {
      try {
        wizardActive = sessionStorage.getItem("unipa.update.wizard.active") === "1";
      } catch (_error) {}
    }
    if (wizardActive && !force) {
      expandDebug("skip", { reason: "wizard-active" });
      return;
    }
    expandAccordionHeaders();
    expandSidebarPanels();
    return waitForExpansionStable();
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

  const WEBLEARNING_ICON_SPECS = [
    { key: "materials", match: /pnlJga023|授業資料/, paths: ["M4 5a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z", "M9 13h6", "M9 17h4"] },
    { key: "assignments", match: /pnlJga005|課題提出/, paths: ["M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2", "M9 3h6a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z", "M9 14l2 2 4-4"] },
    { key: "qa", match: /pnlJga011|Ｑ＆Ａ|Q&A/i, paths: ["M21 11.5a8.5 8.5 0 0 1-12.6 7.4L3 20.5l1.6-4.9A8.5 8.5 0 1 1 21 11.5z", "M9.5 9.5a2.5 2.5 0 0 1 4.9.8c0 1.4-2.4 2-2.4 3.2", "M12 16.5h.01"] },
    { key: "tests", match: /pnlJga007|テスト/, paths: ["M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z", "M14 3v5h5", "M9 13h6", "M9 17h3"] },
    { key: "project", match: /pnlJga015|プロジェクト/, paths: ["M12 3v5", "M12 16v5", "M3 12h5", "M16 12h5", "M12 9a3 3 0 1 0 0 6 3 3 0 1 0 0-6z"] },
    { key: "clicker", match: /pnlJga010|クリッカー/, paths: ["M12 2v4", "M6 8h12a2 2 0 0 1 2 2v8a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3v-8a2 2 0 0 1 2-2z", "M9 13h2", "M13 13h2", "M9 17h6"] },
    { key: "course", match: /pnlJga017|コース学習/, paths: ["M2 10l10-5 10 5-10 5z", "M6 12v5c3 3 9 3 12 0v-5", "M22 10v6"] },
    { key: "status", match: /pnlJga021|学習状況/, paths: ["M4 19h16", "M7 15v-4", "M12 15V7", "M17 15v-7"] },
    { key: "questionnaire", match: /pnlXuk012|アンケート回答/, paths: ["M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z", "M8 10h8", "M8 14h5"] },
    { key: "eval-result", match: /結果照会|結果紹介/, paths: ["M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z", "M21 21l-4.35-4.35", "M8 11h6"] },
    { key: "eval", match: /授業評価/, paths: ["M12 3l2.7 5.5 6.1.9-4.4 4.3 1 6.1L12 16.9 6.6 19.8l1-6.1-4.4-4.3 6.1-.9z"] }
  ];

  function applyClassProfileSidebarFontSize(settings) {
    const html = document.documentElement;
    if (!html) return;
    const active = (namespace.courseColoring?.isClassProfilePage?.() || html.dataset.unipaPage === "profile") && settings?.extensionEnabled !== false;
    if (!active) {
      html.style?.removeProperty?.("--unipa-cp-sidebar-font-size");
      delete html.dataset.unipaCpSidebarFontSize;
      return;
    }
    const raw = Math.round(Number(settings?.classProfileSidebarFontSize));
    const size = Number.isFinite(raw) ? Math.min(22, Math.max(12, raw)) : 14;
    html.style?.setProperty?.("--unipa-cp-sidebar-font-size", `${size}px`);
    html.dataset.unipaCpSidebarFontSize = String(size);
  }

  const wlOriginals = new WeakMap();

  function restoreClassProfileWebLearning() {
    const selector = namespace.selectors?.DOM?.cpFuncPanel || "a.cpFuncPanel";
    document.querySelectorAll(selector).forEach((panel) => {
      if (panel.closest("[data-unipa-extension='true']")) return;
      panel.querySelectorAll(".unipa-weblearning-icon, .unipa-weblearning-new").forEach((node) => node.remove());
      panel.querySelectorAll(".unipa-weblearning-label").forEach((node) => node.classList.remove("unipa-weblearning-label"));
      const saved = wlOriginals.get(panel);
      if (Array.isArray(saved)) {
        for (let i = saved.length - 1; i >= 0; i -= 1) {
          const entry = saved[i];
          if (entry?.node && entry.parent && entry.parent.isConnected && !entry.node.isConnected) {
            const ref = entry.nextSibling && entry.nextSibling.parentNode === entry.parent ? entry.nextSibling : null;
            entry.parent.insertBefore(entry.node, ref);
          }
        }
        wlOriginals.delete(panel);
      }
      delete panel.dataset.unipaWlDone;
      delete panel.dataset.unipaWlKind;
    });
    document.querySelectorAll(".unipa-weblearning-grid").forEach((grid) => grid.classList.remove("unipa-weblearning-grid"));
  }

  function enhanceClassProfileWebLearning(settings) {
    if (settings?.extensionEnabled === false || settings?.classProfileRefineEnabled === false) {
      restoreClassProfileWebLearning();
      return;
    }
    const selector = namespace.selectors?.DOM?.cpFuncPanel || "a.cpFuncPanel";
    const panels = Array.from(document.querySelectorAll(selector));
    if (!panels.length) return;
    panels.forEach((panel) => {
      if (panel.closest("[data-unipa-extension]")) return;
      if (panel.dataset.unipaWlDone === "1") return;
      // 英語表記 (.menuEng) と改行 <br> を退避して削除し、モダン時のみ日本語すっきり表示 (legacy切替で復元可)
      const detached = wlOriginals.get(panel) || [];
      panel.querySelectorAll(".menuEng, br").forEach((node) => {
        detached.push({ node, parent: node.parentNode, nextSibling: node.nextSibling });
        node.remove();
      });
      if (detached.length) wlOriginals.set(panel, detached);

      const labelSpan = panel.querySelector(":scope > span:not([data-unipa-extension])");
      if (labelSpan) labelSpan.classList.add("unipa-weblearning-label");

      const hint = `${panel.className || ""} ${panel.textContent || ""}`;
      const spec = WEBLEARNING_ICON_SPECS.find((entry) => entry.match.test(hint)) || WEBLEARNING_ICON_SPECS[6];
      panel.dataset.unipaWlKind = spec.key;

      if (!panel.querySelector(".unipa-weblearning-icon")) {
        const iconWrap = el("span", "unipa-weblearning-icon");
        iconWrap.dataset.unipaExtension = "true";
        iconWrap.setAttribute("aria-hidden", "true");
        const iconSvg = createSvgIcon(spec.paths, { className: "unipa-weblearning-svg", size: 24, strokeWidth: 1.9, extension: true });
        if (iconSvg) iconWrap.append(iconSvg);
        panel.prepend(iconWrap);
      }

      const isNew = /New\b|New$/i.test(panel.className || "");
      if (isNew && !panel.querySelector(".unipa-weblearning-new")) {
        const badge = el("span", "unipa-weblearning-new", "NEW");
        badge.dataset.unipaExtension = "true";
        panel.append(badge);
      }
      panel.dataset.unipaWlDone = "1";
      panel.closest(".jgMenuArea, .otherMenuArea")?.classList?.add?.("unipa-weblearning-grid");
    });
  }

  // 授業資料一覧の一括DLボタンを「授業資料グループ」見出し上の左側へ置く。
  function injectMaterialBulkButton() {
    if (currentSettings?.materialBulkDownloadEnabled !== true) {
      document.querySelectorAll("[data-unipa-material-bulk='true'], .unipa-material-bulk-left").forEach((element) => element.remove());
      document.getElementById("unipa-material-group-dialog")?.remove();
      return;
    }
    // 旧右端位置 (.btnSelectColLocation) の残骸は取り除く
    document.querySelectorAll(".btnSelectColLocation [data-unipa-material-bulk='true']").forEach((elNode) => elNode.remove());

    const tables = Array.from(document.querySelectorAll("#funcContent .ui-datatable, #funcContent table, .ui-datatable"));
    const materialTables = tables.filter((node) => {
      const targetTable = node.matches("table") ? node : node.querySelector("table");
      return Boolean(targetTable && Array.from(targetTable.querySelectorAll("thead th")).some((cell) => /授業資料名/.test(cell.textContent || "")));
    });
    const hostList = new Set();
    materialTables.forEach((node) => {
      const dt = node.closest(".ui-datatable") || (node.classList?.contains("ui-datatable") ? node : null);
      if (dt) hostList.add(dt);
      else hostList.add(node);
    });

    hostList.forEach((host) => {
      const pagTop = host.querySelector(":scope > .ui-paginator-top, .ui-paginator-top");
      const targetSlot = pagTop || host.parentElement;
      if (!targetSlot) return;
      if (pagTop && pagTop.querySelector(".unipa-material-bulk-left")) return;
      if (!pagTop && host.previousElementSibling?.classList?.contains("unipa-material-bulk-left")) return;

      const wrap = el("div", "unipa-material-bulk-left");
      wrap.dataset.unipaExtension = "true";
      const dlButton = document.createElement("button");
      dlButton.type = "button";
      dlButton.className = "ui-button ui-widget ui-state-default ui-corner-all unipa-material-bulk-btn";
      dlButton.dataset.unipaMaterialBulk = "true";
      dlButton.dataset.unipaExtension = "true";
      dlButton.title = "選択した授業資料を「資料名.拡張子」（複数は資料名フォルダ）として一括ダウンロードします";
      const icon = createSvgIcon(["M12 3v12", "M7 10l5 5 5-5", "M5 20h14"], {
        className: "unipa-material-bulk-svg",
        size: 15,
        strokeWidth: 1.9,
        extension: true
      });
      const label = document.createElement("span");
      label.className = "ui-button-text ui-c";
      label.textContent = "一括DL";
      dlButton.append(...(icon ? [icon] : []), label);
      dlButton.addEventListener("click", openMaterialGroupDialog);
      wrap.append(dlButton);

      if (pagTop) pagTop.prepend(wrap);
      else host.insertAdjacentElement("beforebegin", wrap);
    });
  }

  // 資料名選択ダイアログ。行の授業資料名から候補を作る。
  function collectMaterialTitles() {
    const seen = new Map();
    document.querySelectorAll("td.colSizeTitle a").forEach((link) => {
      if (link.closest("[data-unipa-extension='true']")) return;
      const title = String(link.textContent || "").replace(/[\s　]+/g, " ").trim();
      if (!title || seen.has(title)) return;
      const row = link.closest("tr");
      const group = String(row?.querySelector("td:first-child")?.textContent || "").replace(/[\s　]+/g, " ").trim();
      seen.set(title, group);
    });
    return seen;
  }

  const DL_HISTORY_KEY = "unipa.material.dl.history";

  function readDlHistory() {
    try {
      const raw = localStorage.getItem(DL_HISTORY_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(parsed) ? parsed : []);
    } catch (_error) {
      return new Set();
    }
  }

  function recordDlHistory(course, titles) {
    try {
      const set = readDlHistory();
      (titles || []).forEach((title) => set.add(`${course || ""}::${title}`));
      const trimmed = Array.from(set).slice(-300);
      localStorage.setItem(DL_HISTORY_KEY, JSON.stringify(trimmed));
    } catch (_error) {}
  }

  function openMaterialGroupDialog() {
    document.getElementById("unipa-material-group-dialog")?.remove();
    const seen = collectMaterialTitles();
    const courseName = namespace.scanner?.getCourseContext?.() || "";
    const historySet = readDlHistory();
    const titles = Array.from(seen.keys());
    const hasUnseen = titles.some((title) => !historySet.has(`${courseName}::${title}`));
    const root = el("div");
    root.id = "unipa-material-group-dialog";
    root.dataset.unipaExtension = "true";
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-label", "ダウンロードする授業資料の選択");
    const body = el("div", "unipa-material-group-dialog__body");
    body.append(
      el("strong", "", "DLする授業資料"),
      el("p", "", "添付が1件なら「授業資料名.拡張子」へ名前を変更し、複数ファイルや拡張子不明時は資料名フォルダにまとめて保存します（既DL記録はスキップ可）。")
    );
    const bulkTools = el("div", "unipa-material-group-dialog__tools");
    const list = el("div", "unipa-material-group-dialog__list");
    const boxes = titles.map((title) => {
      const downloadedBefore = historySet.has(`${courseName}::${title}`);
      const box = el("input");
      box.type = "checkbox";
      box.checked = hasUnseen ? !downloadedBefore : true;
      box.value = title;
      box.dataset.downloadedBefore = downloadedBefore ? "1" : "0";
      const suffix = seen.get(title) ? `（${seen.get(title)}）` : "";
      const caption = el("span", "", `${title}${suffix}${downloadedBefore ? " [DL済]" : ""}`);
      const item = el("label", `unipa-material-group-dialog__item${downloadedBefore ? " is-downloaded" : ""}`);
      item.append(box, caption);
      list.append(item);
      return box;
    });
    const setChecked = (predicate) => boxes.forEach((box) => { box.checked = predicate(box); });
    bulkTools.append(
      button("すべて選択", "ui-button ui-widget ui-state-default ui-corner-all ui-button-text-only", () => setChecked(() => true)),
      button("未DLのみ選択", "ui-button ui-widget ui-state-default ui-corner-all ui-button-text-only", () => setChecked((b) => b.dataset.downloadedBefore !== "1")),
      button("すべて解除", "ui-button ui-widget ui-state-default ui-corner-all ui-button-text-only", () => setChecked(() => false))
    );
    body.append(bulkTools, list);
    const actions = el("div", "unipa-material-group-dialog__actions");
    const close = button("閉じる", "ui-button ui-widget ui-state-default ui-corner-all ui-button-text-only", () => root.remove());
    const start = button("DL開始", "ui-button ui-widget ui-state-default ui-corner-all ui-button-text-only", () => {
      const selected = boxes.filter((box) => box.checked).map((box) => box.value);
      if (!selected.length) return;
      root.remove();
      try {
        const run = namespace.updateWizard?.downloadMaterials?.([], { materials: selected });
        Promise.resolve(run)
          .then((res) => {
            if (res !== false && res?.ok !== false) recordDlHistory(courseName, selected);
          })
          .catch((error) => console.error("[k-smappyon] material download failed", error));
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

  function clearShortcutPrefix() {
    shortcutPrefix = "";
    clearTimeout(shortcutPrefixTimer);
    shortcutPrefixTimer = null;
  }

  function isEditableShortcutTarget(target) {
    if (!target || target.nodeType !== Node.ELEMENT_NODE) return false;
    if (target.isContentEditable) return true;
    return Boolean(target.closest?.("input, textarea, select, [contenteditable=''], [contenteditable='true'], .fr-element, .sceditor-container"));
  }

  function hasBlockingOverlay() {
    const dom = namespace.selectors?.DOM || {};
    const overlaySel = [
      dom.settingsOverlay || "#unipa-settings-overlay",
      dom.updateNotice || "#unipa-update-notice",
      dom.onboardingGuide || "#unipa-onboarding-guide",
      dom.onboardingTour || "#unipa-onboarding-tour"
    ].join(", ");
    if (document.querySelector(overlaySel)) {
      return true;
    }
    return Array.from(document.querySelectorAll(".ui-dialog")).some((dialog) => {
      const style = getComputedStyle(dialog);
      return style.display !== "none" && style.visibility !== "hidden";
    });
  }

  function focusPageSearchInput() {
    const isVisibleInput = (el) => {
      if (!el || el.disabled || el.readOnly) return false;
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") return false;
      const rect = el.getBoundingClientRect?.();
      return Boolean(rect && rect.width > 0 && rect.height > 0);
    };
    const candidates = [
      "#unipa-syllabus-refine input[type='search']",
      "#unipa-syllabus-refine input[type='text']",
      "#funcContent input[type='search']",
      "#funcContent .searchArea input[type='text']",
      "#funcContent [id*='search' i] input[type='text']",
      "#funcContent [class*='search' i] input[type='text']",
      "#funcContent input[type='text'][placeholder*='検索']",
      "input[type='search']"
    ];
    for (const selector of candidates) {
      const match = Array.from(document.querySelectorAll(selector)).find(isVisibleInput);
      if (match) {
        match.focus();
        match.select?.();
        return true;
      }
    }
    const panelId = namespace.constants?.PANEL_ID || "unipa-learning-dashboard";
    const taskSearchBtn = document.querySelector(`#${panelId} .is-task-search-cta`);
    if (taskSearchBtn && getComputedStyle(taskSearchBtn).display !== "none") {
      taskSearchBtn.click();
      return true;
    }
    return false;
  }

  function handleKeyboardShortcut(event) {
    if (currentSettings?.extensionEnabled === false) return false;
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return false;
    if (isEditableShortcutTarget(event.target) || hasBlockingOverlay()) {
      clearShortcutPrefix();
      return false;
    }
    const key = String(event.key || "");
    const lower = key.toLowerCase();
    if (shortcutPrefix === "g") {
      clearShortcutPrefix();
      if (!event.shiftKey && lower === "h") {
        event.preventDefault();
        namespace.pageContext?.activateRoute?.("portal");
        return true;
      }
      if (!event.shiftKey && lower === "p") {
        event.preventDefault();
        namespace.pageContext?.activateRoute?.("profile");
        return true;
      }
    }
    if (!event.shiftKey && lower === "g") {
      shortcutPrefix = "g";
      clearTimeout(shortcutPrefixTimer);
      shortcutPrefixTimer = setTimeout(clearShortcutPrefix, 1000);
      return true;
    }
    if (key === "/") {
      if (focusPageSearchInput()) {
        event.preventDefault();
        return true;
      }
    }
    return false;
  }

  function installInteractionRepairs() {
    if (listenersInstalled) return;
    listenersInstalled = true;

    document.addEventListener("scroll", hideOpenSelectPanels, { passive: true, capture: true });

    document.addEventListener("click", (event) => {
      const submit = event.target.closest?.("button, input[type='submit'], input[type='button']");
      const isAjaxSubmit = (submit?.getAttribute?.("onclick") || "").includes("PrimeFaces.ab");
      if (submit && !isAjaxSubmit && document.documentElement.dataset.unipaExtensionEnabled !== "false" && !submit.closest?.("[data-unipa-extension]") && !submit.disabled) {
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
      const courseLink = event.target.closest?.("#funcLeftContent .yobiContArea a.ctrl-globalFixed, #funcLeftContent .yobiContArea a.cpLink, #funcLeftContent .ui-accordion-content a.cpLink");
      if (courseLink && document.documentElement.dataset.unipaExtensionEnabled !== "false") {
        // 授業選択のPOST送信前に、手動で閉じていないパネルの _collapsed 状態を確実に "false" へ揃える
        if (currentSettings?.classProfileAutoExpandEnabled !== false) {
          document.querySelectorAll("#funcLeftContent .yobiContArea").forEach((panel) => {
            if (panel.dataset.unipaUserCollapsed === "true") return;
            const collapsedInput = panel.querySelector("input[id$='_collapsed']");
            if (collapsedInput) collapsedInput.value = "false";
          });
        }
        // クリック直後(0ms)にハイライトを選択科目へ移して遷移開始を視覚化する
        const left = document.getElementById("funcLeftContent");
        const clickedRow = courseLink.closest(".unipa-cp-course-row, .ui-outputpanel, li") || courseLink;
        if (left) {
          left.querySelectorAll(".unipa-cp-current-course, .is-navigating").forEach((el) => {
            el.classList.remove("unipa-cp-current-course", "is-navigating");
          });
          left.querySelectorAll(".targetClass, .selectedCourse").forEach((el) => {
            if (el !== clickedRow) el.classList.add("unipa-cp-prev-target");
          });
        }
        clickedRow.classList.remove("unipa-cp-prev-target");
        clickedRow.classList.add("unipa-cp-current-course", "is-navigating");
      }

      const panelHeader = event.target.closest?.("#funcLeftContent .yobiContArea > .ui-panel-titlebar");
      if (panelHeader && !event.target.closest("a, button")) {
        const panel = panelHeader.closest(".yobiContArea");
        const headerToggler = panelHeader.querySelector(".ui-panel-titlebar-icon");
        if (!headerToggler) return;
        if (panel && event.isTrusted) {
          const content = sidebarPanelContent(headerToggler);
          const wasVisible = content ? getComputedStyle(content).display !== "none" : false;
          if (wasVisible) panel.dataset.unipaUserCollapsed = "true";
          else delete panel.dataset.unipaUserCollapsed;
        }
        clickWithoutJavascriptNav(headerToggler);
      }

      const toggler = event.target.closest?.("#funcLeftContent .yobiContArea .ui-panel-titlebar-icon");
      if (toggler) {
        const panel = toggler.closest(".yobiContArea");
        const content = sidebarPanelContent(toggler);
        const wasVisible = content ? getComputedStyle(content).display !== "none" : false;
        if (panel && event.isTrusted) {
          if (wasVisible) panel.dataset.unipaUserCollapsed = "true";
          else delete panel.dataset.unipaUserCollapsed;
        }
        setTimeout(() => toggleSidebarFallback(toggler, wasVisible), 180);
      }
    }, true);

    document.addEventListener("change", (event) => {
      if (currentSettings?.extensionEnabled === false) return;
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
      if (currentSettings?.extensionEnabled === false) return;
      if (event.key === "Escape") {
        clearShortcutPrefix();
        if (event.target?.closest?.(".fr-popup, .fr-toolbar, .fr-element, .sceditor-container")) return;
        const dialogs = Array.from(document.querySelectorAll(".ui-dialog"))
          .filter((dialog) => getComputedStyle(dialog).display !== "none" && getComputedStyle(dialog).visibility !== "hidden");
        const topDialog = dialogs.at(-1);
        clickWithoutJavascriptNav(topDialog?.querySelector(".ui-dialog-titlebar-close"));
        return;
      }
      handleKeyboardShortcut(event);
    }, true);

    window.addEventListener("resize", scheduleApply, { passive: true });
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

  const COLLAPSED_DAYS_KEY = "unipa.lesson.day.collapsed";

  function readCollapsedDays() {
    try {
      const raw = localStorage.getItem(COLLAPSED_DAYS_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(parsed) ? parsed : []);
    } catch (_error) {
      return new Set();
    }
  }

  function toggleCollapsedDay(day) {
    const set = readCollapsedDays();
    if (set.has(day)) set.delete(day);
    else set.add(day);
    try {
      localStorage.setItem(COLLAPSED_DAYS_KEY, JSON.stringify(Array.from(set)));
    } catch (_error) {}
    return set.has(day);
  }

  const MINI_COPY_ICON_PATHS = ["M9 9h11v11H9z", "M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"];

  function createMiniCopyIcon() {
    return createSvgIcon(MINI_COPY_ICON_PATHS, { size: 12, strokeWidth: 2 });
  }

  function enhancePortalLessonCards(settings) {
    const enabled = settings?.extensionEnabled !== false && settings?.portalLessonCardAssistEnabled !== false;
    document.querySelectorAll("#portalSchedule2 .lessonArea, #portalLessonList .lessonArea").forEach((card) => {
      card.querySelectorAll(".unipa-lesson-color-btn").forEach((n) => n.remove());
      if (!enabled) {
        card.querySelectorAll(".unipa-lesson-copy-btn").forEach((n) => n.remove());
        return;
      }
      const titleEl = card.querySelector(".lessonTitle");
      const btnArea = card.querySelector(".lessonBtnArea");
      const anchorParent = btnArea || titleEl?.parentElement || card.querySelector(".lessonMain");
      if (!anchorParent || !titleEl) return;
      const title = normalize(titleEl.textContent);
      const teacher = normalize(card.querySelector(".teacherName, a[onclick*='teacher'], .lessonMain a:not(.textTitle)")?.textContent);
      const room = normalize(card.querySelector(".roomName, .classroom")?.textContent);
      if (!card.querySelector(".unipa-lesson-copy-btn") && title) {
        const copyBtn = document.createElement("button");
        copyBtn.type = "button";
        copyBtn.className = "unipa-lesson-copy-btn";
        copyBtn.dataset.unipaExtension = "true";
        copyBtn.title = "授業名・教員情報をコピー";
        copyBtn.setAttribute("aria-label", `${title}の授業情報をコピー`);
        const initialIcon = createMiniCopyIcon();
        if (initialIcon) copyBtn.append(initialIcon);
        copyBtn.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          const payload = [title, teacher, room].filter(Boolean).join(" / ");
          navigator.clipboard?.writeText?.(payload).catch(() => {});
          copyBtn.dataset.copied = "1";
          copyBtn.textContent = "済";
          window.setTimeout(() => {
            if (!copyBtn.isConnected) return;
            delete copyBtn.dataset.copied;
            copyBtn.textContent = "";
            const nextIcon = createMiniCopyIcon();
            if (nextIcon) copyBtn.append(nextIcon);
          }, 1200);
        });
        if (btnArea) btnArea.append(copyBtn);
        else titleEl.insertAdjacentElement("afterend", copyBtn);
      }
    });
  }

  let globalUiHooksBound = false;

  function ensureGlobalUiHooks(_settings) {
    if (globalUiHooksBound) return;
    globalUiHooksBound = true;
    document.addEventListener("click", (event) => {
      if (currentSettings?.extensionEnabled === false) return;
      const dayHeader = event.target?.closest?.("#portalLessonList .unipa-lesson-weekday-header");
      if (dayHeader && dayHeader.dataset.weekdayKey) {
        const day = dayHeader.dataset.weekdayKey;
        const collapsed = toggleCollapsedDay(day);
        dayHeader.classList.toggle("is-collapsed", collapsed);
        const ul = dayHeader.parentElement;
        if (ul) {
          let active = false;
          Array.from(ul.children || []).sort((a, b) => Number(a.style.order || 0) - Number(b.style.order || 0)).forEach((el) => {
            if (el === dayHeader) { active = true; return; }
            if (el.classList?.contains("unipa-lesson-weekday-header")) { active = false; return; }
            if (active) el.classList?.toggle?.("unipa-lesson-day-collapsed", collapsed);
          });
        }
      }
    });
  }

  function applySavedCollapsedDays() {
    const collapsedSet = readCollapsedDays();
    const ul = document.querySelector("#portalLessonList ul.ui-datalist-data");
    if (!ul) return;
    let currentDay = "";
    Array.from(ul.children || []).sort((a, b) => Number(a.style.order || 0) - Number(b.style.order || 0)).forEach((el) => {
      if (el.classList?.contains("unipa-lesson-weekday-header")) {
        currentDay = el.dataset.weekdayKey || "";
        el.classList.toggle("is-collapsed", collapsedSet.has(currentDay));
        return;
      }
      if (currentDay && el.matches?.("li.ui-datalist-item")) {
        el.classList.toggle("unipa-lesson-day-collapsed", collapsedSet.has(currentDay));
      }
    });
  }

  function applyPortalLessonLayout(settings) {
    ensureGlobalUiHooks(settings);
    const route = namespace.pageContext?.detectPageType?.() || document.documentElement.dataset.unipaPage || "";
    const active = route === "portal" && settings.extensionEnabled !== false;
    namespace.themeUtils?.applyLessonBoxAttributes?.(document.documentElement, settings, { active });
    if (route === "portal") {
      enhancePortalLessonCards(settings);
      applySavedCollapsedDays();
    }
  }

  const LESSON_BUTTON_ICON_PATHS = {
    syllabus: [
      "M2 4.5h6.5A3.5 3.5 0 0 1 12 8v12a2.5 2.5 0 0 0-2.5-2.5H2z",
      "M22 4.5h-6.5A3.5 3.5 0 0 0 12 8v12a2.5 2.5 0 0 1 2.5-2.5H22z"
    ],
    cp: [
      "M3 4.5h18a1 1 0 0 1 1 1v10.5a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V5.5a1 1 0 0 1 1-1z",
      "M8 21h8",
      "M12 17v4",
      "M7 9h4",
      "M7 12.5h9"
    ]
  };

  function classifyLessonControl(control) {
    if (!control) return "";
    if (control.dataset?.unipaLessonIcon === "syllabus" || control.dataset?.unipaLessonIcon === "cp") {
      return control.dataset.unipaLessonIcon;
    }
    const text = controlText(control);
    if (/^シラバス(?:照会|紹介)/.test(text)) return "syllabus";
    if (/^クラスプロファイル/.test(text)) return "cp";
    return "";
  }

  function hideLessonButtonText(control) {
    const labelSpan = control.querySelector(".ui-button-text");
    if (labelSpan) {
      labelSpan.classList.add("unipa-lesson-btn-label");
      return;
    }
    Array.from(control.childNodes).forEach((node) => {
      if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim()) return;
      const wrap = document.createElement("span");
      wrap.className = "unipa-lesson-btn-label";
      wrap.dataset.unipaLessonTextWrap = "true";
      wrap.textContent = node.textContent;
      node.replaceWith(wrap);
    });
  }

  function restoreLessonButtonIcons() {
    document.querySelectorAll(".unipa-lesson-btn-svg").forEach((svg) => svg.remove());
    document.querySelectorAll("[data-unipa-lesson-text-wrap='true']").forEach((wrap) => {
      wrap.replaceWith(document.createTextNode(wrap.textContent || ""));
    });
    document.querySelectorAll(".unipa-lesson-btn-label").forEach((label) => label.classList.remove("unipa-lesson-btn-label"));
    document.querySelectorAll(".unipa-lesson-iconized").forEach((control) => {
      control.classList.remove("unipa-lesson-iconized");
      delete control.dataset.unipaLessonIcon;
      if (control.dataset.unipaAddedTitle) {
        control.removeAttribute("title");
        delete control.dataset.unipaAddedTitle;
      }
      if (control.dataset.unipaAddedAria) {
        control.removeAttribute("aria-label");
        delete control.dataset.unipaAddedAria;
      }
    });
    document.querySelectorAll(".unipa-lesson-btn-area-iconized").forEach((area) => area.classList.remove("unipa-lesson-btn-area-iconized"));
  }

  const LESSON_WEEKDAYS = ["月", "火", "水", "木", "金", "土", "日", "その他"];

  function extractWeekdayFromText(headText, titleText) {
    const periodMatch = String(headText || "").match(/([0-9０-９]+)/);
    const period = periodMatch
      ? Number(periodMatch[1].replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)))
      : 95;
    let day = "";
    const headDay = String(headText || "").match(/^([月火水木金土日])(?:曜?日?)?(?:\s|$|[0-9０-９])/u)
      || String(headText || "").match(/([月火水木金土日])曜日?/u);
    if (headDay) {
      day = headDay[1];
    } else if (titleText) {
      const titleEndDay = String(titleText).match(/([月火水木金土日])曜日?(?:オンデマンド[^】\]\)）]*)?[】\]\)）\s]*$/u)
        || String(titleText).match(/([月火水木金土日])曜日?/u);
      if (titleEndDay) day = titleEndDay[1];
    }
    const dayIdx = LESSON_WEEKDAYS.indexOf(day);
    return {
      day: dayIdx >= 0 ? LESSON_WEEKDAYS[dayIdx] : "その他",
      dayIdx: dayIdx >= 0 ? dayIdx : LESSON_WEEKDAYS.length - 1,
      period
    };
  }

  function parseLessonWeekdayOrder(item) {
    return extractWeekdayFromText(
      normalize(item.querySelector(".lessonHead")?.textContent),
      normalize(item.querySelector(".lessonTitle")?.textContent)
    );
  }

  function clearLessonWeekdayHeaders() {
    document.querySelectorAll("#portalLessonList .unipa-lesson-weekday-header").forEach((node) => node.remove());
    document.querySelectorAll("#portalLessonList ul.ui-datalist-data > li.ui-datalist-item").forEach((node) => {
      node.classList.remove("unipa-lesson-day-collapsed");
      if (node.dataset.unipaWeekdayOrdered) {
        node.style.order = "";
        delete node.dataset.unipaWeekdayOrdered;
      }
    });
  }

  function organizeLessonListByWeekday(settings) {
    const route = namespace.pageContext?.detectPageType?.() || document.documentElement.dataset.unipaPage || "";
    if (route !== "portal" || settings?.extensionEnabled === false) {
      clearLessonWeekdayHeaders();
      return;
    }
    const ul = document.querySelector("#portalLessonList ul.ui-datalist-data");
    if (!ul) return;
    const rawItems = Array.from(ul.children || []).filter(
      (node) => node.matches?.("li.ui-datalist-item") && !node.classList?.contains("unipa-lesson-weekday-header")
    );
    if (!rawItems.length) return;

    const annotated = rawItems.map((li, index) => {
      const info = parseLessonWeekdayOrder(li);
      const titleText = normalize(li.querySelector(".lessonTitle")?.textContent);
      return { li, index, titleText, ...info };
    });

    const sorted = [...annotated].sort((a, b) =>
      (a.dayIdx - b.dayIdx) || (a.period - b.period) || (a.index - b.index)
    );
    const groups = [];
    sorted.forEach((entry) => {
      let grp = groups.find((g) => g.day === entry.day);
      if (!grp) {
        grp = { day: entry.day, entries: [] };
        groups.push(grp);
      }
      grp.entries.push(entry);
    });

    // UNIPA の collectData() は #funcForm 内の input (jugyoMemo 等) の DOM 順を比較して未保存判定するため、
    // 既存の li.ui-datalist-item は DOM 上で一切移動せず、CSS の order で視覚的に曜日グループ順へ並べる。
    let orderRank = 1;
    const desiredItemOrders = new Map();
    const desiredHeaders = [];
    groups.forEach((g, grpIdx) => {
      desiredHeaders.push({
        day: g.day,
        count: String(g.entries.length),
        order: String(orderRank++),
        isFirst: grpIdx === 0
      });
      g.entries.forEach((entry) => {
        desiredItemOrders.set(entry.li, String(orderRank++));
      });
    });

    const currentHeaders = Array.from(ul.querySelectorAll(":scope > li.unipa-lesson-weekday-header"));
    const headersMatch = currentHeaders.length === desiredHeaders.length && desiredHeaders.every((dh, idx) => {
      const ch = currentHeaders[idx];
      return ch.dataset.weekdayKey === dh.day && ch.dataset.weekdayCount === dh.count && ch.style.order === dh.order;
    });
    const itemsMatch = rawItems.every((li) => li.style.order === desiredItemOrders.get(li));
    if (headersMatch && itemsMatch) return;

    ul.querySelectorAll(":scope > .unipa-lesson-weekday-header").forEach((node) => node.remove());
    desiredHeaders.forEach((dh) => {
      const headerLi = document.createElement("li");
      headerLi.className = `ui-datalist-item unipa-lesson-weekday-header ctrl-ignoreModify${dh.isFirst ? " is-first-group" : ""}`;
      headerLi.dataset.unipaExtension = "true";
      headerLi.dataset.weekdayKey = dh.day;
      headerLi.dataset.weekdayCount = dh.count;
      headerLi.style.order = dh.order;
      const label = el("span", "unipa-lesson-weekday-label", dh.day === "その他" ? "その他" : `${dh.day}曜日`);
      const count = el("span", "unipa-lesson-weekday-count", dh.count);
      headerLi.append(label, count);
      ul.append(headerLi);
    });
    rawItems.forEach((li) => {
      li.style.order = desiredItemOrders.get(li) || "";
      li.dataset.unipaWeekdayOrdered = "1";
    });
  }

  function enhanceClassProfileSidebar(settings) {
    if (settings?.extensionEnabled === false || settings?.classProfileRefineEnabled === false || !namespace.courseColoring?.isClassProfilePage?.()) {
      restoreClassProfileCourseRows();
      return;
    }
    namespace.earlyUx?.decorateClassProfileRows?.(document, settings);
  }

  function applyClassProfileEmptyWeekdays(settings) {
    if (settings?.extensionEnabled === false || !namespace.courseColoring?.isClassProfilePage?.()) {
      restoreHiddenByReason("cp-empty-weekday");
      return;
    }
    document.querySelectorAll("#funcLeftContent .yobiContArea").forEach((panel) => {
      const content = panel.querySelector(":scope > .ui-panel-content");
      const toggler = panel.querySelector(":scope > .ui-panel-titlebar .ui-panel-titlebar-icon");
      const hasCourseLink = Boolean(content?.querySelector("a"));
      setHidden(panel, !hasCourseLink && !toggler, "cp-empty-weekday");
    });
  }

  function applyLessonButtonIcons(settings) {
    const route = namespace.pageContext?.detectPageType?.() || document.documentElement.dataset.unipaPage || "";
    const enabled = route === "portal"
      && settings?.extensionEnabled !== false
      && settings?.portalLessonButtonIconsEnabled !== false;
    if (!enabled) {
      restoreLessonButtonIcons();
      return;
    }
    const controlSel = namespace.selectors?.DOM?.lessonBtnControl || "#portalSchedule2 .lessonBtnArea button, #portalSchedule2 .lessonBtnArea a";
    const areaSel = namespace.selectors?.DOM?.lessonBtnArea || "#portalSchedule2 .lessonBtnArea";
    document.querySelectorAll(controlSel).forEach((control) => {
      const kind = classifyLessonControl(control);
      if (!kind) return;
      if (control.dataset.unipaLessonIcon === kind && control.querySelector(".unipa-lesson-btn-svg")) return;
      const fallbackLabel = kind === "syllabus" ? "シラバス照会" : "クラスプロファイル";
      if (!control.title) {
        control.title = fallbackLabel;
        control.dataset.unipaAddedTitle = "1";
      }
      if (!control.getAttribute("aria-label")) {
        control.setAttribute("aria-label", control.title || fallbackLabel);
        control.dataset.unipaAddedAria = "1";
      }
      control.dataset.unipaLessonIcon = kind;
      control.classList.add("unipa-lesson-iconized");
      control.closest(areaSel)?.classList?.add("unipa-lesson-btn-area-iconized");
      hideLessonButtonText(control);
      if (!control.querySelector(".unipa-lesson-btn-svg")) {
        const iconSvg = createSvgIcon(LESSON_BUTTON_ICON_PATHS[kind] || [], {
          className: "unipa-lesson-btn-svg",
          size: 16,
          strokeWidth: 1.9,
          extension: true
        });
        if (iconSvg) control.prepend(iconSvg);
      }
    });
  }

  // --- 公式設定「テーマ設定」タブへの k-smappyon テーマ・背景設定統合 ---
  const OFFICIAL_THEME_ROOT_ID = "unipa-official-theme-settings";
  let officialThemeBgUrl = "";
  let officialThemeBgLoaded = false;
  let officialThemeSaveTimer = null;
  let officialThemeStatusTimer = null;

  const themeColorPatch = (c) => ({
    customThemeEnabled: true,
    customThemeBg: c.bg,
    customThemeSurface: c.surface,
    customThemeText: c.text,
    customThemeAccent: c.accent
  });

  function setOfficialThemeStatus(message, tone = "info") {
    const elStatus = document.querySelector(`#${OFFICIAL_THEME_ROOT_ID} .unipa-official-theme-status`);
    if (!elStatus) return;
    clearTimeout(officialThemeStatusTimer);
    elStatus.textContent = message || "";
    elStatus.dataset.tone = tone;
    if (message && tone !== "error") {
      officialThemeStatusTimer = setTimeout(() => {
        if (elStatus.isConnected) {
          elStatus.textContent = "変更は自動保存されます";
          elStatus.dataset.tone = "muted";
        }
      }, 3200);
    }
  }

  function resolveEffectiveModeForOfficialAuto(modeValue) {
    const mode = String(modeValue || currentSettings?.themeMode || "system");
    const prefersDark = Boolean(window.matchMedia?.("(prefers-color-scheme: dark)")?.matches);
    return namespace.themeUtils?.resolveThemeMode?.(mode, prefersDark) || (prefersDark ? "dark" : "light");
  }

  async function extractAutoColorPatch(dataUrl, modeValue = currentSettings?.themeMode) {
    if (!dataUrl) return null;
    const effMode = resolveEffectiveModeForOfficialAuto(modeValue);
    const derived = await namespace.themeUtils?.extractThemeFromDataUrl?.(dataUrl, effMode).catch(() => null);
    return derived ? { effMode, colors: themeColorPatch(derived) } : null;
  }

  async function persistOfficialThemePatch(patch, { statusText = "保存しました", immediate = true } = {}) {
    const run = async () => {
      const next = await namespace.storage.setSettings(patch);
      currentSettings = next;
      namespace.storage?.sendMessage?.({ type: "UNIPA_SETTINGS_CHANGED" }).catch?.(() => {});
      syncOfficialThemeUi(next);
      if (statusText) setOfficialThemeStatus(statusText, "saved");
    };
    clearTimeout(officialThemeSaveTimer);
    if (immediate) return run().catch(() => setOfficialThemeStatus("設定の保存に失敗しました", "error"));
    officialThemeSaveTimer = setTimeout(() => {
      run().catch(() => setOfficialThemeStatus("設定の保存に失敗しました", "error"));
    }, 120);
    return Promise.resolve();
  }

  async function loadOfficialThemeBgUrl() {
    const bgKey = namespace.constants?.storageKeys?.customBgImage || "unipa.custom.bg-image";
    try {
      const bag = await namespace.storage.read(bgKey);
      const raw = typeof bag?.[bgKey] === "string" ? bag[bgKey] : "";
      officialThemeBgUrl = namespace.themeUtils?.isValidBackgroundImageDataUrl?.(raw) ? raw : "";
    } catch (_error) {
      officialThemeBgUrl = "";
    }
    officialThemeBgLoaded = true;
    syncOfficialThemeBgPreview();
  }

  function syncOfficialThemeBgPreview() {
    const root = document.getElementById(OFFICIAL_THEME_ROOT_ID);
    if (!root) return;
    const valid = Boolean(namespace.themeUtils?.isValidBackgroundImageDataUrl?.(officialThemeBgUrl));
    const wrap = root.querySelector(".unipa-official-bg-preview");
    const img = root.querySelector(".unipa-official-bg-preview img");
    const empty = root.querySelector(".unipa-official-bg-placeholder");
    const meta = root.querySelector(".unipa-official-bg-meta");
    const clearBtn = root.querySelector("[data-official-action='clear-bg']");
    wrap?.classList.toggle("is-empty", !valid);
    if (img) {
      img.hidden = !valid;
      if (valid) img.src = officialThemeBgUrl;
      else img.removeAttribute("src");
    }
    if (empty) empty.hidden = valid;
    if (meta) {
      meta.textContent = valid
        ? `設定済み（約 ${Math.max(1, Math.round((officialThemeBgUrl.length * 0.75) / 1024))} KB）`
        : "背景画像は未設定です";
    }
    if (clearBtn) {
      clearBtn.disabled = !valid;
      clearBtn.classList.toggle("ui-state-disabled", !valid);
    }
  }

  function syncOfficialThemeBg(dataUrl) {
    officialThemeBgUrl = namespace.themeUtils?.isValidBackgroundImageDataUrl?.(dataUrl) ? dataUrl : "";
    officialThemeBgLoaded = true;
    syncOfficialThemeBgPreview();
  }

  function createOfficialSwitch(key, ariaLabel, onToggle) {
    const sw = el("div", "ui-inputswitch ui-widget ui-widget-content ui-corner-all unipa-official-switch");
    sw.dataset.officialSwitch = key;
    sw.setAttribute("role", "switch");
    sw.setAttribute("aria-checked", "false");
    sw.setAttribute("aria-label", ariaLabel);
    sw.tabIndex = 0;

    const offPart = el("div", "ui-inputswitch-off");
    offPart.append(el("span", "", "いいえ"));
    const onPart = el("div", "ui-inputswitch-on ui-state-active");
    onPart.append(el("span", "", "はい"));
    sw.append(offPart, onPart, el("div", "ui-inputswitch-handle ui-state-default"));

    const trigger = (event) => {
      event.preventDefault();
      if (!sw.classList.contains("ui-state-disabled")) onToggle(sw.getAttribute("aria-checked") !== "true");
    };
    sw.addEventListener("click", trigger);
    sw.addEventListener("keydown", (event) => {
      if (event.key === " " || event.key === "Enter") trigger(event);
    });
    return sw;
  }

  function setOfficialSwitchState(sw, checked, disabled = false) {
    if (!sw) return;
    sw.classList.toggle("is-on", Boolean(checked));
    sw.classList.toggle("ui-state-disabled", Boolean(disabled));
    sw.setAttribute("aria-checked", String(Boolean(checked)));
    sw.setAttribute("aria-disabled", String(Boolean(disabled)));
  }

  function createOfficialButton(label, iconClass, actionName, onClick) {
    const cls = `ui-button ui-widget ui-state-default ui-corner-all ${iconClass ? "ui-button-text-icon-left" : "ui-button-text-only"} unipa-official-btn`;
    const btn = el("button", cls);
    btn.type = "button";
    if (actionName) btn.dataset.officialAction = actionName;
    if (iconClass) btn.append(el("span", `ui-button-icon-left ui-icon ui-c fa fa-fw ${iconClass}`));
    btn.append(el("span", "ui-button-text ui-c", label));
    btn.addEventListener("click", (event) => {
      event.preventDefault();
      if (!btn.disabled) onClick(event);
    });
    return btn;
  }

  function buildOfficialThemeSettingsPanel() {
    const wrap = el("div");
    wrap.id = OFFICIAL_THEME_ROOT_ID;
    wrap.dataset.unipaExtension = "official-theme-settings";

    const sep = el("hr", "ui-separator ui-state-default ui-corner-all dashBorder");
    const frame = el("table", "ui-panelgrid ui-widget framePanel unipa-official-theme-frame");
    frame.setAttribute("role", "grid");
    const frameBody = el("tbody");

    // 説明行（公式フレーム先頭行と同じ .ui-outputlabel 構成）
    const introTr = el("tr", "ui-widget-content ui-panelgrid-even");
    const introTd = el("td", "ui-panelgrid-cell");
    const introHead = el("div", "unipa-official-theme-head");
    const introLabel = el("label", "ui-outputlabel ui-widget unipa-official-theme-title", "k-smappyon テーマ・背景設定（変更は即座に反映され、上の表示イメージでも確認できます）");
    const status = el("span", "unipa-official-theme-status", "変更は自動保存されます");
    status.dataset.tone = "muted";
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    introHead.append(introLabel, status);
    introTd.append(introHead);
    introTr.append(introTd);

    // 本体 2 列テーブル（公式 .smallSingleTable 準拠）
    const bodyTr = el("tr", "ui-widget-content ui-panelgrid-odd");
    const bodyTd = el("td", "ui-panelgrid-cell");
    const grid = el("table", "ui-panelgrid ui-widget smallSingleTable unipa-official-theme-table");
    grid.setAttribute("role", "grid");
    const gridBody = el("tbody");

    const addRow = (titleText, contentNodes, rowIdx) => {
      const tr = el("tr", `ui-widget-content ${rowIdx % 2 === 0 ? "ui-panelgrid-even" : "ui-panelgrid-odd"}`);
      const th = el("td", "ui-panelgrid-cell ui-widget-header unipa-official-theme-th", titleText);
      th.setAttribute("role", "gridcell");
      const td = el("td", "ui-panelgrid-cell unipa-official-theme-td");
      td.setAttribute("role", "gridcell");
      td.append(...contentNodes);
      tr.append(th, td);
      gridBody.append(tr);
    };

    // 1. テーマの色（公式フォントサイズ選択と同一の .ui-selectonebutton）
    const modeRow = el("div", "unipa-official-inline");
    const modeSeg = el("div", "ui-selectonebutton ui-buttonset ui-widget ui-corner-all unipa-official-seg");
    modeSeg.dataset.officialSeg = "themeMode";
    [
      { value: "system", label: "システムに合わせる", corner: "ui-corner-left" },
      { value: "light", label: "ライト", corner: "" },
      { value: "dark", label: "ダーク", corner: "ui-corner-right" }
    ].forEach((opt) => {
      const btn = el("button", `ui-button ui-widget ui-state-default ui-button-text-only ${opt.corner}`.trim());
      btn.type = "button";
      btn.dataset.officialMode = opt.value;
      btn.setAttribute("aria-pressed", "false");
      btn.append(el("span", "ui-button-text ui-c", opt.label));
      btn.addEventListener("click", async (event) => {
        event.preventDefault();
        if (btn.disabled) return;
        const patch = { themeMode: opt.value };
        const auto = currentSettings?.customBgAutoThemeEnabled === true
          ? await extractAutoColorPatch(officialThemeBgUrl, opt.value)
          : null;
        if (auto) {
          Object.assign(patch, auto.colors);
          return persistOfficialThemePatch(patch, {
            statusText: auto.effMode === "dark" ? "ダークモード準拠の配色へ自動調整しました" : "ライトモード準拠の配色へ自動調整しました"
          });
        }
        return persistOfficialThemePatch(patch, { statusText: `テーマを「${opt.label}」に変更しました` });
      });
      modeSeg.append(btn);
    });
    const modeNote = el("span", "unipa-official-note");
    modeNote.dataset.officialNote = "themeMode";
    modeRow.append(modeSeg, modeNote);
    addRow("テーマの色", [modeRow], 0);

    // 2. カスタムカラー（公式 .ui-inputswitch + プリセット + 4色ピッカー）
    const colorTop = el("div", "unipa-official-inline");
    colorTop.append(
      createOfficialSwitch("customThemeEnabled", "カスタムカラーを使う", (checked) => {
        const patch = checked ? { customThemeEnabled: true } : { customThemeEnabled: false, customBgAutoThemeEnabled: false };
        persistOfficialThemePatch(patch, { statusText: checked ? "カスタムカラーをONにしました" : "カスタムカラーをOFFにしました" });
      }),
      el("span", "unipa-official-note", "好きな背景色・パネル色・文字色・アクセント色へ自由に変更します")
    );

    const presetBar = el("div", "unipa-official-presets");
    (namespace.constants?.customThemePresets || []).forEach((preset) => {
      const chip = el("button", "ui-button ui-widget ui-state-default ui-corner-all ui-button-text-only unipa-official-preset");
      chip.type = "button";
      chip.dataset.officialPreset = preset.id;
      chip.setAttribute("aria-pressed", "false");
      const inner = el("span", "ui-button-text ui-c unipa-official-preset__inner");
      const dots = el("span", "unipa-official-preset__dots");
      dots.setAttribute("aria-hidden", "true");
      [preset.bg, preset.surface, preset.accent].forEach((hex) => {
        const dot = el("i");
        dot.style.backgroundColor = hex;
        dots.append(dot);
      });
      inner.append(dots, el("span", "", preset.label));
      chip.append(inner);
      chip.addEventListener("click", (event) => {
        event.preventDefault();
        persistOfficialThemePatch({ customBgAutoThemeEnabled: false, ...themeColorPatch(preset) }, {
          statusText: `プリセット「${preset.label}」を適用しました`
        });
      });
      presetBar.append(chip);
    });

    const pickerGrid = el("div", "unipa-official-pickers");
    pickerGrid.dataset.officialGroup = "customColors";
    [
      { key: "customThemeBg", label: "背景" },
      { key: "customThemeSurface", label: "パネル" },
      { key: "customThemeText", label: "文字" },
      { key: "customThemeAccent", label: "アクセント" }
    ].forEach((spec) => {
      const box = el("label", "unipa-official-picker");
      const input = el("input");
      input.type = "color";
      input.dataset.officialColor = spec.key;
      const code = el("code", "unipa-official-picker__code");
      code.dataset.officialColorCode = spec.key;
      input.addEventListener("input", () => {
        code.textContent = String(input.value || "").toUpperCase();
        persistOfficialThemePatch({ customBgAutoThemeEnabled: false, customThemeEnabled: true, [spec.key]: input.value }, {
          statusText: "カスタムカラーを更新しました",
          immediate: false
        });
      });
      box.append(el("span", "unipa-official-picker__label", spec.label), input, code);
      pickerGrid.append(box);
    });
    addRow("カスタムカラー", [colorTop, presetBar, pickerGrid], 1);

    // 3. 背景画像（公式 .ui-inputswitch + プレビュー + 公式 .ui-button）
    const bgTop = el("div", "unipa-official-inline");
    bgTop.append(
      createOfficialSwitch("customBgEnabled", "背景画像を表示する", (checked) => {
        persistOfficialThemePatch({ customBgEnabled: checked }, {
          statusText: checked ? "背景画像をONにしました" : "背景画像をOFFにしました"
        });
      }),
      el("span", "unipa-official-note unipa-official-bg-meta", "背景画像は未設定です")
    );

    const bgControls = el("div", "unipa-official-bg-row");
    const previewWrap = el("div", "unipa-official-bg-preview is-empty");
    const previewImg = el("img");
    previewImg.alt = "背景画像プレビュー";
    previewImg.hidden = true;
    previewWrap.append(previewImg, el("span", "unipa-official-bg-placeholder", "画像なし"));

    const fileInput = el("input");
    fileInput.type = "file";
    fileInput.accept = "image/png,image/jpeg,image/webp,image/gif";
    fileInput.hidden = true;
    fileInput.dataset.officialFile = "customBg";
    fileInput.addEventListener("change", async () => {
      const file = fileInput.files?.[0];
      fileInput.value = "";
      if (!file) return;
      try {
        setOfficialThemeStatus("背景画像を最適化中…", "info");
        const dataUrl = await namespace.themeUtils.compressImageFileToDataUrl(file);
        const bgKey = namespace.constants?.storageKeys?.customBgImage || "unipa.custom.bg-image";
        await namespace.storage.write({ [bgKey]: dataUrl });
        syncOfficialThemeBg(dataUrl);
        namespace.earlyUx?.refreshCustomBackground?.(currentSettings, dataUrl);
        const patch = { customBgEnabled: true };
        const auto = currentSettings?.customBgAutoThemeEnabled === true ? await extractAutoColorPatch(dataUrl) : null;
        if (auto) Object.assign(patch, auto.colors);
        await persistOfficialThemePatch(patch, {
          statusText: auto
            ? (auto.effMode === "dark" ? "背景画像を設定し、ダーク準拠で自動配色しました" : "背景画像を設定し、ライト準拠で自動配色しました")
            : "背景画像を設定しました"
        });
      } catch (err) {
        setOfficialThemeStatus(err?.message || "背景画像を読み込めませんでした", "error");
      }
    });

    const bgBtns = el("div", "unipa-official-btn-group");
    bgBtns.append(
      createOfficialButton("画像を選択", "fa-upload", "select-bg", () => fileInput.click()),
      createOfficialButton("画像を削除", "fa-trash", "clear-bg", async () => {
        const bgKey = namespace.constants?.storageKeys?.customBgImage || "unipa.custom.bg-image";
        await namespace.storage.remove(bgKey);
        syncOfficialThemeBg("");
        namespace.earlyUx?.refreshCustomBackground?.(currentSettings, "");
        await persistOfficialThemePatch({ customBgEnabled: false, customBgAutoThemeEnabled: false }, { statusText: "背景画像を削除しました" });
      })
    );
    bgControls.append(previewWrap, bgBtns, fileInput);
    addRow("背景画像", [bgTop, bgControls], 2);

    // 4. 画像から自動配色（公式 .ui-inputswitch）
    const autoRow = el("div", "unipa-official-inline");
    autoRow.append(
      createOfficialSwitch("customBgAutoThemeEnabled", "背景画像に合わせて配色を自動調整する", async (checked) => {
        if (!checked) {
          return persistOfficialThemePatch({ customBgAutoThemeEnabled: false }, { statusText: "画像からの自動配色をOFFにしました" });
        }
        if (!officialThemeBgLoaded) await loadOfficialThemeBgUrl();
        if (!officialThemeBgUrl) {
          return persistOfficialThemePatch({ customBgAutoThemeEnabled: true }, { statusText: "背景画像を選ぶと自動で配色を調整します" });
        }
        const auto = await extractAutoColorPatch(officialThemeBgUrl);
        const patch = auto ? { customBgAutoThemeEnabled: true, ...auto.colors } : { customBgAutoThemeEnabled: true };
        return persistOfficialThemePatch(patch, {
          statusText: auto
            ? (auto.effMode === "dark" ? "背景画像からダークモード準拠で自動配色しました" : "背景画像からライトモード準拠で自動配色しました")
            : "画像からの自動配色をONにしました"
        });
      }),
      el("span", "unipa-official-note", "ライト／ダーク設定に合わせて背景画像から配色を自動調整します")
    );
    addRow("画像から自動配色", [autoRow], 3);

    // 5. 背景の調整スライダー（暗さ / ぼかし / パネル不透明度）
    const slidersWrap = el("div", "unipa-official-sliders");
    [
      { key: "customBgOverlayOpacity", label: "背景の暗さ", min: 0, max: 85, step: 5, unit: "%" },
      { key: "customBgBlur", label: "ぼかし", min: 0, max: 12, step: 1, unit: "px" },
      { key: "customBgPanelOpacity", label: "パネルの不透明度", min: 65, max: 100, step: 1, unit: "%" }
    ].forEach((spec) => {
      const row = el("label", "unipa-official-slider");
      const range = el("input");
      range.type = "range";
      range.min = String(spec.min);
      range.max = String(spec.max);
      range.step = String(spec.step);
      range.dataset.officialRange = spec.key;
      const val = el("span", "unipa-official-slider__val");
      val.dataset.officialRangeVal = spec.key;
      range.addEventListener("input", () => {
        const n = Number(range.value);
        val.textContent = `${n}${spec.unit}`;
        persistOfficialThemePatch({ [spec.key]: n }, { statusText: `${spec.label}を ${n}${spec.unit} に更新しました`, immediate: false });
      });
      row.append(el("span", "unipa-official-slider__label", spec.label), range, val);
      slidersWrap.append(row);
    });
    addRow("背景の調整", [slidersWrap], 4);

    // 6. 科目ごとの色分け（公式 .ui-inputswitch）
    const courseColorRow = el("div", "unipa-official-inline");
    courseColorRow.append(
      createOfficialSwitch("courseColorCodingEnabled", "科目ごとの色分けを表示する", (checked) => {
        persistOfficialThemePatch({ courseColorCodingEnabled: checked }, {
          statusText: checked ? "科目ごとの色分けをONにしました" : "科目ごとの色分けをOFFにしました"
        });
      }),
      el("span", "unipa-official-note", "授業カード・曜日別の科目カラーを適用します")
    );
    addRow("科目ごとの色分け", [courseColorRow], 5);

    grid.append(gridBody);
    bodyTd.append(grid);
    bodyTr.append(bodyTd);
    frameBody.append(introTr, bodyTr);
    frame.append(frameBody);
    wrap.append(sep, frame);
    return wrap;
  }

  function syncOfficialThemeUi(settings) {
    const root = document.getElementById(OFFICIAL_THEME_ROOT_ID);
    if (!root || !settings) return;
    const defaults = namespace.constants?.defaults || {};
    const themeMode = String(settings.themeMode || defaults.themeMode || "system");
    const customOn = settings.customThemeEnabled === true;
    const autoOn = settings.customBgAutoThemeEnabled === true;
    const bgOn = settings.customBgEnabled === true;
    const modeDisabled = customOn && !autoOn;

    root.querySelectorAll("[data-official-mode]").forEach((btn) => {
      const active = btn.dataset.officialMode === themeMode;
      btn.classList.toggle("ui-state-active", active);
      btn.classList.toggle("ui-state-disabled", modeDisabled);
      btn.disabled = modeDisabled;
      btn.setAttribute("aria-pressed", String(active));
    });
    const modeNote = root.querySelector("[data-official-note='themeMode']");
    if (modeNote) {
      modeNote.textContent = modeDisabled ? "手動カスタムカラーONのため固定中（画像自動配色ON時は切替可）" : "";
    }

    setOfficialSwitchState(root.querySelector("[data-official-switch='customThemeEnabled']"), customOn);
    setOfficialSwitchState(root.querySelector("[data-official-switch='customBgEnabled']"), bgOn);
    setOfficialSwitchState(root.querySelector("[data-official-switch='customBgAutoThemeEnabled']"), autoOn);
    setOfficialSwitchState(root.querySelector("[data-official-switch='courseColorCodingEnabled']"), settings.courseColorCodingEnabled !== false);

    const presets = namespace.constants?.customThemePresets || [];
    const curColors = {
      bg: String(settings.customThemeBg || defaults.customThemeBg || "").toLowerCase(),
      surface: String(settings.customThemeSurface || defaults.customThemeSurface || "").toLowerCase(),
      text: String(settings.customThemeText || defaults.customThemeText || "").toLowerCase(),
      accent: String(settings.customThemeAccent || defaults.customThemeAccent || "").toLowerCase()
    };
    const matchedPreset = presets.find((p) =>
      p.bg.toLowerCase() === curColors.bg &&
      p.surface.toLowerCase() === curColors.surface &&
      p.text.toLowerCase() === curColors.text &&
      p.accent.toLowerCase() === curColors.accent
    )?.id || "";
    root.querySelectorAll("[data-official-preset]").forEach((chip) => {
      const selected = customOn && chip.dataset.officialPreset === matchedPreset;
      chip.classList.toggle("ui-state-active", selected);
      chip.setAttribute("aria-pressed", String(selected));
    });

    const colorGroup = root.querySelector("[data-official-group='customColors']");
    if (colorGroup) colorGroup.classList.toggle("is-dimmed", !customOn);
    ["customThemeBg", "customThemeSurface", "customThemeText", "customThemeAccent"].forEach((key) => {
      const input = root.querySelector(`[data-official-color='${key}']`);
      const code = root.querySelector(`[data-official-color-code='${key}']`);
      const val = String(settings[key] || defaults[key] || "#ffffff").toLowerCase();
      if (input) {
        if (document.activeElement !== input) input.value = val;
        input.disabled = !customOn;
      }
      if (code) code.textContent = val.toUpperCase();
    });

    [
      { key: "customBgOverlayOpacity", unit: "%" },
      { key: "customBgBlur", unit: "px" },
      { key: "customBgPanelOpacity", unit: "%" }
    ].forEach(({ key, unit }) => {
      const input = root.querySelector(`[data-official-range='${key}']`);
      const valEl = root.querySelector(`[data-official-range-val='${key}']`);
      const val = settings[key] ?? defaults[key] ?? 0;
      if (input) {
        if (document.activeElement !== input) input.value = String(val);
        input.disabled = !bgOn;
      }
      if (valEl) valEl.textContent = `${val}${unit}`;
    });
    syncOfficialThemeBgPreview();
  }

  function applyOfficialThemeSettingsIntegration(settings) {
    const sel = namespace.selectors?.DOM?.officialThemeTab || "[id='funcForm:tabArea:themeTab'], [id$=':themeTab']";
    const host = document.querySelector(sel);
    if (!host) return;
    let panel = document.getElementById(OFFICIAL_THEME_ROOT_ID);
    if (!panel || !host.contains(panel)) {
      panel?.remove();
      panel = buildOfficialThemeSettingsPanel();
      host.append(panel);
      if (!officialThemeBgLoaded) loadOfficialThemeBgUrl();
    }
    syncOfficialThemeUi(settings);
  }

  function applyNow() {
    if (!currentSettings || applying) return;
    applying = true;
    observer?.disconnect();
    try {
      const route = namespace.pageContext?.detectPageType?.() || document.documentElement.dataset.unipaPage || "";
      applyPortalLessonLayout(currentSettings);
      captureFunctionHeader();
      removeInvalidCharacterLimitDisplay();
      if (route === "login") {
        triggerAutoLogin(currentSettings);
      } else {
        if (hasLoggedInNavShell(document)) {
          resetRedirectCountIfLoggedIn();
          resetSessionReturnCooldown();
        }
        maybeReturnToLoginOnSessionTimeout(currentSettings);
      }
      if (route === "portal") {
        applyDeadlineTabVisibility(currentSettings);
        applyMonthTabVisibility(currentSettings);
        applyOfficialShortcutTabs(currentSettings);
        applyPortalMainVisibility(currentSettings);
        organizeLessonListByWeekday(currentSettings);
        applyLessonButtonIcons(currentSettings);
      } else {
        clearLessonWeekdayHeaders();
        restoreLessonButtonIcons();
      }
      applyPortalSubVisibility(currentSettings);
      applyFeatureVisibility(currentSettings);
      applyHeaderActionVisibility(currentSettings);
      applyKsmappyonSettingsButton(currentSettings);
      applyHeaderPersonalInfoVisibility(currentSettings);
      applyFooterVisibility(currentSettings);
      repairDialogControls();
      repairChoiceControls();
      if (route !== "login") {
        applyClassProfileSidebarFontSize(currentSettings);
        enhanceClassProfileWebLearning(currentSettings);
        applyClassProfileEmptyWeekdays(currentSettings);
        enhanceClassProfileSidebar(currentSettings);
        expandClassProfileAccordions(currentSettings);
        markCoursesWithAssignments(currentSettings).catch(() => null);
        injectMaterialBulkButton();
        applyOfficialThemeSettingsIntegration(currentSettings);
      }
      applyCourseColors(currentSettings);
      applyHeaderLogoReplacement(currentSettings);
      applyFunctionHeaderVisibility();
    } finally {
      applying = false;
      observeDocument();
    }
  }

  function scheduleApply() {
    if (currentSettings?.extensionEnabled === false) return;
    clearTimeout(timer);
    timer = setTimeout(applyNow, 150);
  }

  function start(settings) {
    currentSettings = settings || currentSettings || {};
    installInteractionRepairs();
    applyNow();
    if (!observer && document.documentElement) {
      observer = new MutationObserver((mutations) => {
        if (!applying && !mutationsEveryExtension(mutations)) scheduleApply();
      });
      observeDocument();
    }
  }

  // 自身の挿入による再適用連鎖を抑止する
  function isExtensionNode(node) {
    const element = node?.nodeType === 1 ? node : node?.parentElement;
    return Boolean(element?.closest?.("[data-unipa-extension], [data-unipa-cp-part], #unipa-update-wizard, #unipa-material-download, #unipa-material-group-dialog"));
  }

  function restoreClassProfileCourseRows() {
    document.querySelectorAll(".unipa-cp-vod-pill").forEach((pill) => {
      const raw = pill.querySelector(".unipa-sr-only")?.textContent || "";
      if (raw) pill.replaceWith(document.createTextNode(raw));
      else pill.remove();
    });
    document.querySelectorAll(".unipa-cp-title-text, .unipa-cp-row-meta").forEach((wrap) => {
      while (wrap.firstChild) {
        const child = wrap.firstChild;
        if (child.nodeType === 1 && child.classList?.contains("unipa-cp-course-code")) {
          wrap.parentNode?.insertBefore(document.createTextNode(child.textContent || ""), wrap);
          child.remove();
        } else {
          wrap.parentNode?.insertBefore(child, wrap);
        }
      }
      wrap.remove();
    });
    document.querySelectorAll(".unipa-cp-course-row").forEach((el) => {
      el.classList.remove("unipa-cp-course-row");
      if (el.dataset.unipaCpOrdered) {
        el.style.order = "";
        delete el.dataset.unipaCpOrdered;
      }
      delete el.dataset.unipaCpPending;
      delete el.dataset.unipaCpMetaDone;
    });
  }

  function mutationsEveryExtension(mutations) {
    return (mutations || []).every((mutation) => {
      if (isExtensionNode(mutation.target)) return true;
      if (mutation.type === "childList") {
        const nodes = [...(mutation.addedNodes || []), ...(mutation.removedNodes || [])];
        return !nodes.length || nodes.every((node) => node.nodeType !== 1 || isExtensionNode(node));
      }
      return false;
    });
  }

  function applySettings(settings) {
    currentSettings = settings || {};
    assignmentMarkAt = 0;
    // 実settingsを早期適用側へ同期 (古いスナップショットでの再差し替えを防ぐ)
    namespace.earlyUx?.updateSettings?.(currentSettings);
    start(currentSettings);
  }

  function restoreOriginalUi() {
    clearTimeout(timer);
    timer = null;
    clearShortcutPrefix();
    observer?.disconnect();

    document.querySelectorAll(`.${HIDDEN_CLASS}`).forEach((element) => {
      element.classList.remove(HIDDEN_CLASS);
      delete element.dataset.unipaHiddenReason;
    });
    restoreClassProfileCourseRows();
    restoreClassProfileWebLearning();
    restoreTopMenuEnhancement();
    document.querySelectorAll("[data-unipa-extension]").forEach((element) => element.remove());
    document.querySelectorAll(".unipa-dialog-close, .unipa-choice-control")
      .forEach((element) => element.classList.remove("unipa-dialog-close", "unipa-choice-control"));
    document.querySelectorAll(".unipa-portal-main-flattened, .unipa-weblearning-grid")
      .forEach((element) => element.classList.remove("unipa-portal-main-flattened", "unipa-weblearning-grid"));
    document.querySelectorAll("[data-unipa-busy-at]").forEach((element) => delete element.dataset.unipaBusyAt);
    restoreLessonButtonIcons();

    const html = document.documentElement;
    [
      "unipa-top-menu-hidden",
      "unipa-header-actions-hidden", "unipa-function-header-hidden"
    ].forEach((name) => html.classList.remove(name));
    html.style.removeProperty("--unipa-cp-sidebar-font-size");
    delete html.dataset.unipaCpSidebarFontSize;
    document.getElementById("unipa-material-group-dialog")?.remove();
    document.querySelectorAll(".unipa-cp-current-course, .is-navigating, .unipa-cp-prev-target")
      .forEach((el) => el.classList.remove("unipa-cp-current-course", "is-navigating", "unipa-cp-prev-target"));
    clearCourseFlags();
    namespace.themeUtils?.applyLessonBoxAttributes?.(html, null, { active: false });
  }

  function stop() {
    currentSettings = { extensionEnabled: false };
    clearTimeout(timer);
    timer = null;
    clearTimeout(autoLoginTimer);
    autoLoginTimer = null;
    clearTimeout(sessionReturnTimer);
    sessionReturnTimer = null;
    sessionReturnFired = false;
    clearTimeout(officialThemeSaveTimer);
    officialThemeSaveTimer = null;
    clearTimeout(officialThemeStatusTimer);
    officialThemeStatusTimer = null;
    document.getElementById(OFFICIAL_THEME_ROOT_ID)?.remove();
    document.getElementById("unipa-material-group-dialog")?.remove();
    ssoObserver?.disconnect();
    ssoObserver = null;
    autoLoginFired = false;
    document.getElementById("unipa-auto-login-banner")?.remove();
    document.getElementById(SESSION_TIMEOUT_BANNER_ID)?.remove();
    namespace.headerLogo?.restoreAll?.();
    clearForeignCourseColors();
    clearCourseFlags();
    clearLessonWeekdayHeaders();
    restoreClassProfileCourseRows();
    restoreClassProfileWebLearning();
    restoreTopMenuEnhancement();
    restoreHiddenByReason("cp-empty-weekday");
    restoreLessonButtonIcons();
    document.querySelectorAll("[data-unipa-extension='portal-nav-shortcut']").forEach((el) => el.remove());
    document.querySelectorAll(".unipa-cp-current-course, .is-navigating, .unipa-cp-prev-target")
      .forEach((el) => el.classList.remove("unipa-cp-current-course", "is-navigating", "unipa-cp-prev-target"));
    const rootEl = document.documentElement;
    if (rootEl) {
      rootEl.style.removeProperty("--unipa-cp-sidebar-font-size");
      delete rootEl.dataset.unipaCpSidebarFontSize;
    }
    namespace.themeUtils?.applyLessonBoxAttributes?.(document.documentElement, null, { active: false });
    clearShortcutPrefix();
    observer?.disconnect();
    observer = null;
  }

  namespace.pageEnhancer = {
    applySettings,
    stop,
    restoreOriginalUi,
    expandAccordions: expandClassProfileAccordions,
    detectSessionTimeoutErrorPage,
    resolveLoginReturnUrl,
    syncOfficialThemeBg
  };
  globalThis.UnipaExt = namespace;
})();
