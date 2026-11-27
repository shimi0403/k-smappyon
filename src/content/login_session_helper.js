(function () {
  "use strict";

  const namespace = globalThis.UnipaExt || {};
  const normalize = (value) => namespace.utils?.normalizeText?.(value)
    || String(value || "").replace(/[\s　]+/g, " ").trim();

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
  let autoLoginTouchBound = false;
  let autoLoginTimer = null;
  let ssoObserver = null;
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

  function resetRedirectCountIfLoggedIn() {
    try {
      if (!sessionStorage.getItem(AUTO_LOGIN_LOOP_KEY)) return;
      sessionStorage.removeItem(AUTO_LOGIN_LOOP_KEY);
      namespace.utils?.debugLog?.("login", "自動ログイン連続カウント解除", {});
    } catch (_error) { /* ignore */ }
  }

  function maybeAutoLoginClick(settings, pc) {
    const debug = (reason, extra) => namespace.utils?.debugLog?.("login", `自動ログイン${reason}`, extra);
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
    const watchRoot = namespace.utils?.getObserveBodyRoot?.() || document.documentElement;
    if (!watchRoot) return;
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
    ssoObserver.observe(watchRoot, { childList: true, subtree: true });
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
      namespace.utils?.debugLog?.("login", "自動ログイン中止", { reason: "ユーザー操作" });
    });
    banner.append(text, cancel);
    document.body?.prepend(banner);
  }

  const SESSION_TIMEOUT_RETURN_DELAY_MS = 900;
  const SESSION_TIMEOUT_COOLDOWN_MS = 60 * 1000;
  const SESSION_COOLDOWN_STABLE_RESET_MS = 15 * 1000;
  const SESSION_TIMEOUT_LOOP_KEY = "unipa.session-timeout.return-state";
  const SESSION_TIMEOUT_BANNER_ID = "unipa-session-timeout-banner";
  const DEFAULT_LOGIN_ENTRY_PATH = "/uprx/up/pk/pky001/Pky00101.xhtml";
  const PAGE_BOOTED_AT = Date.now();
  let sessionReturnTimer = null;
  let sessionReturnFired = false;
  let sessionReturnUserTouched = false;
  let sessionReturnTouchBound = false;

  function hasLoggedInNavShell(doc = document) {
    if (!doc?.getElementById) return false;
    return Boolean(
      doc.getElementById("headerForm") ||
      doc.getElementById("menuForm") ||
      doc.getElementById("mainMenu") ||
      doc.getElementById("portalDate") ||
      doc.getElementById("portalSupport") ||
      doc.getElementById("portalCont") ||
      doc.getElementById("funcForm") ||
      doc.getElementById("funcContent")
    );
  }

  function isLoginEntryPathname(pathname) {
    const clean = String(pathname || "").toLowerCase();
    if (!clean || clean === "/" || clean === "/uprx" || clean === "/uprx/") return true;
    if (/^\/uprx\/(?:mobile)?shibbolethauthservlet\/?$/i.test(clean)) return true;
    return /\/up\/pk\/pky(?:001|501)\/(?:pky(?:001|501)01\.xhtml)?$/i.test(clean);
  }

  function isElementHidden(el) {
    if (!el || typeof el !== "object") return false;
    if (el.hidden === true || el.getAttribute?.("aria-hidden") === "true") return true;
    if (el.style?.display === "none" || el.style?.visibility === "hidden") return true;
    if (el.classList?.contains?.("ui-helper-hidden") || el.classList?.contains?.("ui-hidden-container")) return true;
    try {
      if (typeof getComputedStyle === "function" && typeof Element !== "undefined" && el instanceof Element) {
        const cs = getComputedStyle(el);
        if (cs.display === "none" || cs.visibility === "hidden") return true;
      }
    } catch (_error) {}
    return false;
  }

  // 非表示要素・FOUC隠し中・<script>混入の textContent 誤読を防ぐ。
  // 実ブラウザでは innerText を優先し、非表示時は空文字を返す (テスト用モックのみ textContent 許容)。
  function readVisibleText(el) {
    if (!el || isElementHidden(el)) return "";
    if (typeof el.innerText === "string") return normalize(el.innerText);
    return normalize(el.textContent || "");
  }

  function detectSessionTimeoutErrorPage(doc = document, loc = location) {
    if (!doc) return false;
    if (doc.readyState === "loading") return false;
    if (doc.getElementById?.("loginForm")) return false;
    if (doc.querySelector?.("input[type='password']")) return false;
    try {
      if (new URLSearchParams(loc?.search || "").has("guestlogin")) return false;
    } catch (_error) {}
    if (isLoginEntryPathname(loc?.pathname)) return false;

    // ログイン直後 (Pky00102.xhtml 等) の公式 FOUC 隠し中は絶対に誤判定しない
    if (isElementHidden(doc.body)) return false;

    const titleText = normalize(doc.title || "");
    const bodyText = readVisibleText(doc.body);
    const fullText = `${titleText} ${bodyText}`;
    if (/システム停止中|サービス停止中|定期メンテナンス中|2:00[〜～~-]5:00\s*はサービス停止/.test(fullText)) {
      return false;
    }

    const hasNav = hasLoggedInNavShell(doc);
    const errFormEl = doc.getElementById?.("errForm") || null;
    const errFormText = readVisibleText(errFormEl);
    const isErrorTitle = /error\s*page|エラーページ|エラー|システムエラー|セッションエラー/i.test(titleText);
    const isErrorShell = isErrorTitle || !hasNav;
    // ログイン済みナビ/フォームシェルが存在し、かつ可視の #errForm も無い通常画面は対象外
    if (hasNav && !errFormText) return false;
    const targetText = errFormText || (isErrorShell ? bodyText : "");
    if (!targetText) return false;

    // 複数タブ競合エラーは元タブのセッションを壊さないため自動復帰対象外とする
    if (/別の画面で操作|他の画面で操作|別画面で操作/.test(targetText)) return false;

    const hasSessionWord = /セッション.{0,16}(?:切れ|タイムアウト|無効|有効期限|終了)|タイムアウト(?:しました|となり|が発生)|長時間.{0,20}(?:操作|放置)|一定時間.{0,20}(?:操作|放置)|自動的にログアウト/.test(targetText);
    const hasReloginPrompt = /(?:再度|もう一度|改めて|はじめから|最初から)?ログイン(?:し直|しなお|をやり直|を行って|して(?:くだ|下さ|いただ))|再ログイン/.test(targetText);
    return hasSessionWord || (isErrorShell && (isErrorTitle || Boolean(errFormText)) && hasReloginPrompt);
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
      const prev = readSessionReturnState();
      if (!prev?.lastAt) return;
      // 正常画面に到達して一定時間安定滞在した後にのみクールダウンを解除する
      // (ログイン直後の即時再発でクールダウンが消えて無限ループするのを防ぐ)
      const now = Date.now();
      if (now - PAGE_BOOTED_AT < 5000 || now - Number(prev.lastAt) < SESSION_COOLDOWN_STABLE_RESET_MS) return;
      sessionStorage.removeItem(SESSION_TIMEOUT_LOOP_KEY);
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
        namespace.utils?.debugLog?.("login", "セッション切れ自動復帰中止", { reason: "ユーザー操作" });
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
      namespace.utils?.debugLog?.("login", "セッション切れ自動復帰抑止", { reason: "クールダウン中" });
      showSessionTimeoutBanner(targetUrl, { suppressed: true });
      return;
    }

    if (!sessionReturnUserTouched && !sessionReturnTouchBound) {
      sessionReturnTouchBound = true;
      const markTouched = () => { sessionReturnUserTouched = true; };
      document.addEventListener("pointerdown", markTouched, { capture: true, once: true });
      document.addEventListener("keydown", markTouched, { capture: true, once: true });
    }

    namespace.utils?.debugLog?.("login", "セッション切れ自動復帰予約", { targetUrl });
    showSessionTimeoutBanner(targetUrl, { suppressed: false });
    clearTimeout(sessionReturnTimer);
    sessionReturnTimer = setTimeout(() => {
      if (sessionReturnUserTouched) {
        document.getElementById(SESSION_TIMEOUT_BANNER_ID)?.remove();
        namespace.utils?.debugLog?.("login", "セッション切れ自動復帰中止", { reason: "待機中のユーザー操作" });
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

  function stop() {
    clearTimeout(autoLoginTimer);
    autoLoginTimer = null;
    clearTimeout(sessionReturnTimer);
    sessionReturnTimer = null;
    sessionReturnFired = false;
    ssoObserver?.disconnect();
    ssoObserver = null;
    autoLoginFired = false;
    document.getElementById("unipa-auto-login-banner")?.remove();
    document.getElementById(SESSION_TIMEOUT_BANNER_ID)?.remove();
  }

  namespace.loginSessionHelper = {
    hasLoggedInNavShell,
    detectSessionTimeoutErrorPage,
    resolveLoginReturnUrl,
    resetRedirectCountIfLoggedIn,
    resetSessionReturnCooldown,
    maybeReturnToLoginOnSessionTimeout,
    triggerAutoLogin,
    stop
  };
  globalThis.UnipaExt = namespace;
})();
