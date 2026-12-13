(() => {
  "use strict";

  const REQUEST_EVENT = "unipa-ui-helper:navigate-request";
  const RESPONSE_EVENT = "unipa-ui-helper:navigate-response";
  const REQUEST_ATTRIBUTE = "data-unipa-navigation-request";
  const RESPONSE_ATTRIBUTE = "data-unipa-navigation-response";
  const SESSION_REQUEST_EVENT = "unipa-ui-helper:session-request";
  const SESSION_RESPONSE_EVENT = "unipa-ui-helper:session-response";
  const SESSION_REQUEST_ATTRIBUTE = "data-unipa-session-request";
  const SESSION_RESPONSE_ATTRIBUTE = "data-unipa-session-response";
  const TIMER_REQUEST_EVENT = "unipa-ui-helper:timer-request";
  const TIMER_RESPONSE_EVENT = "unipa-ui-helper:timer-response";
  const TIMER_REQUEST_ATTRIBUTE = "data-unipa-timer-request";
  const TIMER_RESPONSE_ATTRIBUTE = "data-unipa-timer-response";
  let navigationLockedUntil = 0;
  let timerKeeper = null;
  let timerObserver = null;
  let answerTimerStopped = false;
  let rawSubmitAns;
  let rawSetRemainingTime = null;
  let rawRemoveTime = null;
  let rawAddTime = null;

  // 属性値は "true" / "shortcut-tab" 等が混在するため値指定せず自前UIを排除する。
  const EXTENSION_ROOT_SELECTOR = "#unipa-learning-dashboard, [data-unipa-extension], [id^='unipa-ui-helper-']";

  const ROUTES = {
    portal: {
      labels: ["TOP", "ホーム"],
      selectors: ["#headerForm > header > a:first-child", "#headerForm\\:logo", "button[id$=':logo']"]
    },
    questionnaires: { labels: ["アンケート回答"] },
    assignment: { labels: ["課題提出", "課題一覧"] },
    attendance: { labels: ["学生出欠状況確認", "出欠状況確認"] },
    lottery: { labels: ["抽選希望登録"] },
    grades: { labels: ["成績照会"] },
    timetable: { labels: ["学生時間割表"] },
    bulletin: { labels: ["掲示板"] },
    profile: { labels: ["クラスプロファイル", "クラスプロファイルトップ"] }
  };

  function normalize(value) {
    return String(value || "").replace(/[\s　]+/g, " ").trim();
  }

  function isExtensionControl(element) {
    return Boolean(element?.closest?.(EXTENSION_ROOT_SELECTOR));
  }

  function isVisible(element) {
    if (!element || element.disabled) return false;
    let current = element;
    while (current && current.nodeType === Node.ELEMENT_NODE) {
      const style = getComputedStyle(current);
      if (style.display === "none" || style.visibility === "hidden") return false;
      current = current.parentElement;
    }
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function controlText(element) {
    const label = element.querySelector?.(".ui-button-text, .ui-menuitem-text");
    return normalize(label?.textContent || element.value || element.innerText || element.textContent || element.title);
  }

  function selectorControl(routeConfig) {
    for (const selector of routeConfig.selectors || []) {
      const element = document.querySelector(selector);
      if (element && !isExtensionControl(element)) return element;
    }
    return null;
  }

  // ホームの今日の授業カードのクラスプロファイルボタン (onclick が addSubmitParam('funcForm'))
  // をその遷移に使う (実DOMの遷移コマンドが最も確実)。profileルートのみ対象。
  function hasFuncFormSubmit(element) {
    const onclick = String(element?.getAttribute?.("onclick") || "");
    return onclick.includes("addSubmitParam('funcForm'");
  }

  function scoreControl(element, labels, route = "") {
    if (!element || isExtensionControl(element)) return -1;
    const text = controlText(element);
    const exactIndex = labels.findIndex((label) => text === label);
    const partialIndex = labels.findIndex((label) => text.includes(label));
    if (exactIndex < 0 && partialIndex < 0) return -1;

    let score = exactIndex >= 0 ? 1000 - exactIndex : 700 - partialIndex;
    if (isVisible(element)) score += 300;
    if (element.matches("#funcHeader button, #funcHeader a, [id^='functionHeaderForm'] button")) score += 180;
    if (element.matches("button.ui-button, input[type='submit'], input[type='button']")) score += 80;
    if (element.matches("#menu a.ui-menuitem-link")) score += 40;
    if (element.hasAttribute("data-pfconfirmcommand")) score += 30;
    if (route === "profile" && hasFuncFormSubmit(element)) score += 400;
    if (element.classList.contains("dispNone")) score -= 250;
    return score;
  }

  function findOfficialControl(route) {
    const config = ROUTES[route];
    if (!config) return null;
    const direct = selectorControl(config);
    if (direct) return direct;

    const candidates = Array.from(document.querySelectorAll(
      "#funcHeader button, #funcHeader a, #menu a.ui-menuitem-link, " +
      "button, a, input[type='button'], input[type='submit'], [role='menuitem']"
    ));

    return candidates
      .map((element) => ({ element, score: scoreControl(element, config.labels || [], route) }))
      .filter((candidate) => candidate.score >= 0)
      .sort((left, right) => right.score - left.score)[0]?.element || null;
  }

  function parsePrimeFacesParams(command) {
    const params = {};
    const matcher = /['"]([^'"]+)['"]\s*:\s*['"]([^'"]*)['"]/g;
    let match;
    while ((match = matcher.exec(String(command || "")))) params[match[1]] = match[2];
    return params;
  }

  function submitFormParams(form, params) {
    if (!form) return false;
    const temporary = [];
    Object.entries(params || {}).forEach(([name, value]) => {
      let input = Array.from(form.elements || []).find((item) => item.name === name);
      if (!input) {
        input = document.createElement("input");
        input.type = "hidden";
        input.name = name;
        form.appendChild(input);
        temporary.push(input);
      }
      input.value = value;
    });
    try {
      HTMLFormElement.prototype.submit.call(form);
      return true;
    } catch (_error) {
      temporary.forEach((input) => input.remove());
      return false;
    }
  }

  function submitJsfFallback(control) {
    const command = control.getAttribute?.("data-pfconfirmcommand") || "";
    const form = control.closest?.("form") || document.getElementById("menuForm") || document.getElementById("headerForm") || document.getElementById("functionHeaderForm");
    return submitFormParams(form, parsePrimeFacesParams(command));
  }

  // menuid指定の画面遷移 (HAR実測: FULL POST + menuForm:mainMenu_menuid)。
  // ラベル探しより堅牢。フォーム内のViewState・トークンは生DOMの値を使う。
  function submitMenuid(menuid) {
    if (!/^[\d_]+$/.test(String(menuid || ""))) return false;
    const form = document.getElementById("menuForm");
    if (!form) return false;
    try {
      if (typeof globalThis.collectData === "function") globalThis.initData = globalThis.collectData();
    } catch (_error) {}
    return submitFormParams(form, {
      "menuForm:mainMenu": "menuForm:mainMenu",
      "menuForm:mainMenu_menuid": String(menuid),
      "rx.sync.source": "menuForm:mainMenu"
    });
  }

  function activateControl(control) {
    if (!control) return { ok: false, reason: "control-not-found" };
    const isHomeControl = control.matches("#headerForm > header > a:first-child, [id$=':logo']");
    const text = isHomeControl ? "ホーム" : controlText(control);

    try {
      if (isVisible(control)) control.scrollIntoView({ block: "center", inline: "nearest", behavior: "auto" });
      control.click();
      // click() 成功時は生 submit を追加で発火しない。
      // form.submit() はクリック元ボタンの name=value を持たず、
      // 二重POSTで ViewExpired になりトップ(ホーム)へ弾かれる实测がある。
    } catch (error) {
      if (!submitJsfFallback(control)) {
        return { ok: false, reason: "click-failed", detail: error?.message || String(error) };
      }
    }

    return { ok: true, label: text, mode: isVisible(control) ? "visible-control" : "jsf-command" };
  }

  function respond(responseAttribute, responseEvent, payload) {
    const root = document.documentElement;
    if (!root) return;
    root.setAttribute(responseAttribute, JSON.stringify(payload));
    document.dispatchEvent(new Event(responseEvent));
  }

  function handleRequest() {
    const root = document.documentElement;
    if (!root) return;
    let request;
    try {
      request = JSON.parse(root.getAttribute(REQUEST_ATTRIBUTE) || "{}");
    } catch (_error) {
      respond(RESPONSE_ATTRIBUTE, RESPONSE_EVENT, { ok: false, reason: "invalid-request" });
      return;
    }

    if (!request.id || !ROUTES[request.route]) {
      respond(RESPONSE_ATTRIBUTE, RESPONSE_EVENT, { id: request.id || "", ok: false, reason: "unknown-route" });
      return;
    }

    const now = Date.now();
    if (now < navigationLockedUntil) {
      respond(RESPONSE_ATTRIBUTE, RESPONSE_EVENT, { id: request.id, route: request.route, ok: false, reason: "navigation-in-progress" });
      return;
    }
    navigationLockedUntil = now + 1200;

    if (request.menuid) {
      const ok = submitMenuid(request.menuid);
      if (!ok) navigationLockedUntil = 0;
      respond(RESPONSE_ATTRIBUTE, RESPONSE_EVENT, {
        id: request.id, route: request.route, ok,
        ...(ok ? { mode: "menuid" } : { reason: "menuid-submit-failed" })
      });
      return;
    }
    const result = activateControl(findOfficialControl(request.route));
    if (!result?.ok) navigationLockedUntil = 0;
    respond(RESPONSE_ATTRIBUTE, RESPONSE_EVENT, { id: request.id, route: request.route, ...result });
  }


  function primeFacesQueueBusy() {
    try {
      const queue = globalThis.PrimeFaces?.ajax?.Queue;
      return typeof queue?.isEmpty === "function" ? !queue.isEmpty() : false;
    } catch (_error) {
      return false;
    }
  }

  function isVisibleOverlayElement(node) {
    if (!node || node.hidden || node.getAttribute?.("aria-hidden") === "true") return false;
    if (node.classList?.contains?.("ui-helper-hidden") || node.classList?.contains?.("ui-hidden-container")) return false;
    try {
      const cs = getComputedStyle(node);
      return cs.display !== "none" && cs.visibility !== "hidden";
    } catch (_error) {
      return true;
    }
  }

  function handleSessionRequest() {
    const root = document.documentElement;
    if (!root) return;
    let request = null;
    try {
      request = JSON.parse(root.getAttribute(SESSION_REQUEST_ATTRIBUTE) || "{}");
    } catch (_error) {
      respond(SESSION_RESPONSE_ATTRIBUTE, SESSION_RESPONSE_EVENT, { ok: false, state: "失敗", reason: "invalid-request" });
      return;
    }
    if (!request?.id) {
      respond(SESSION_RESPONSE_ATTRIBUTE, SESSION_RESPONSE_EVENT, { ok: false, state: "失敗", reason: "missing-id" });
      return;
    }
    if (primeFacesQueueBusy()) {
      respond(SESSION_RESPONSE_ATTRIBUTE, SESSION_RESPONSE_EVENT, { id: request.id, ok: true, state: "待機", method: "公式通知確認", detail: "画面の通信処理中だったため延期しました。" });
      return;
    }
    const blockingOverlay = Array.from(document.querySelectorAll(".ui-blockui")).some(isVisibleOverlayElement);
    const errForm = document.getElementById("errForm");
    const hasVisibleErrForm = Boolean(errForm && isVisibleOverlayElement(errForm));
    const hasHeaderViewState = Boolean(document.querySelector("#headerForm input[name='javax.faces.ViewState']"));
    if (blockingOverlay || !hasHeaderViewState || hasVisibleErrForm || /error\s*page/i.test(document.title || "")) {
      respond(SESSION_RESPONSE_ATTRIBUTE, SESSION_RESPONSE_EVENT, { id: request.id, ok: true, state: "待機", method: "公式通知確認", detail: "画面状態が安全でないため延期しました。" });
      return;
    }

    const officialPoll = globalThis.asyncResultNoticePoll;
    if (typeof officialPoll !== "function") {
      respond(SESSION_RESPONSE_ATTRIBUTE, SESSION_RESPONSE_EVENT, { id: request.id, ok: true, state: "待機", method: "公式通知確認", detail: "この画面には安全に利用できる公式の通知確認処理がありません。" });
      return;
    }

    const prevLoadingFlag = globalThis.showAjaxLoadingFlg;
    try {
      globalThis.showAjaxLoadingFlg = false;
      officialPoll();
      respond(SESSION_RESPONSE_ATTRIBUTE, SESSION_RESPONSE_EVENT, { id: request.id, ok: true, state: "維持", method: "公式通知確認", detail: "K-SMAPYⅡが元から備える通知確認通信を使用しました。" });
    } catch (error) {
      globalThis.showAjaxLoadingFlg = prevLoadingFlag;
      respond(SESSION_RESPONSE_ATTRIBUTE, SESSION_RESPONSE_EVENT, { id: request.id, ok: false, state: "失敗", method: "公式通知確認", detail: error?.message || String(error) });
    }
  }

  // 回答時間制限タイマーの自動提出 (submitAns) のみを停止し、残り時間のカウントダウン表示は進める。
  // <script> 評価や function 宣言による上書きを 0ms で捕えるため、
  // getter/setter トラップ + removeTime/addTime/setRemainingTime 呼び出し前ガード + 200ms keeper で守る。
  function blockedSubmitAns(...args) {
    if (!answerTimerStopped) {
      return typeof rawSubmitAns === "function" ? rawSubmitAns.apply(this, args) : undefined;
    }
    const root = document.documentElement;
    if (root) {
      root.setAttribute("data-unipa-timer-blocked", "true");
      document.dispatchEvent(new CustomEvent("unipa-ui-helper:timer-blocked"));
    }
  }

  function timerSubmitGetter() {
    return answerTimerStopped ? blockedSubmitAns : rawSubmitAns;
  }

  function timerSubmitSetter(fn) {
    if (typeof fn === "function" && fn !== blockedSubmitAns) rawSubmitAns = fn;
    else if (fn == null) rawSubmitAns = fn;
  }

  function installSubmitAnsTrap() {
    const desc = Object.getOwnPropertyDescriptor(globalThis, "submitAns");
    if (desc && desc.get === timerSubmitGetter) return true;
    if (desc && desc.configurable === false) return false;
    try {
      if (typeof globalThis.submitAns === "function" && globalThis.submitAns !== blockedSubmitAns) {
        rawSubmitAns = globalThis.submitAns;
      }
      Object.defineProperty(globalThis, "submitAns", {
        configurable: true,
        enumerable: true,
        get: timerSubmitGetter,
        set: timerSubmitSetter
      });
      return true;
    } catch (_error) {
      return false;
    }
  }

  function wrapRunner(name, storeGetter, storeSetter) {
    const current = globalThis[name];
    if (typeof current !== "function" || current._unipaWrapped) return;
    storeSetter(current);
    const wrapped = function (...args) {
      if (answerTimerStopped) neutralizeAnswerTimer();
      const orig = storeGetter() || current;
      return typeof orig === "function" ? orig.apply(this, args) : undefined;
    };
    wrapped._unipaWrapped = true;
    try { globalThis[name] = wrapped; } catch (_error) {}
  }

  function neutralizeAnswerTimer() {
    answerTimerStopped = true;
    if (!installSubmitAnsTrap()) {
      try {
        if (typeof globalThis.submitAns === "function" && globalThis.submitAns !== blockedSubmitAns) {
          rawSubmitAns = globalThis.submitAns;
          globalThis.submitAns = blockedSubmitAns;
        }
      } catch (_error) {}
    }
    wrapRunner("setRemainingTime", () => rawSetRemainingTime, (fn) => { rawSetRemainingTime = fn; });
    wrapRunner("removeTime", () => rawRemoveTime, (fn) => { rawRemoveTime = fn; });
    wrapRunner("addTime", () => rawAddTime, (fn) => { rawAddTime = fn; });
  }

  // 停止を取り消す (設定をOFFにしたときなど)。
  function resumeAnswerTimer() {
    answerTimerStopped = false;
    if (timerKeeper) {
      clearInterval(timerKeeper);
      timerKeeper = null;
    }
    if (timerObserver) {
      timerObserver.disconnect();
      timerObserver = null;
    }
    const desc = Object.getOwnPropertyDescriptor(globalThis, "submitAns");
    if (desc && desc.get === timerSubmitGetter) {
      // accessor trapが残っている間は rawSubmitAns を保持する
      // (getterが停止解除時に本物を返す。null化すると submitAns が undefined 化する)
    } else {
      if (rawSubmitAns) {
        try { globalThis.submitAns = rawSubmitAns; } catch (_error) {}
      }
      rawSubmitAns = undefined;
    }
    if (rawSetRemainingTime) {
      try { globalThis.setRemainingTime = rawSetRemainingTime; } catch (_error) {}
      rawSetRemainingTime = null;
    }
    if (rawRemoveTime) {
      try { globalThis.removeTime = rawRemoveTime; } catch (_error) {}
      rawRemoveTime = null;
    }
    if (rawAddTime) {
      try { globalThis.addTime = rawAddTime; } catch (_error) {}
      rawAddTime = null;
    }
    document.documentElement?.removeAttribute?.("data-unipa-timer-blocked");
  }

  function handleTimerRequest() {
    const root = document.documentElement;
    if (!root) return;
    let request = null;
    try {
      request = JSON.parse(root.getAttribute(TIMER_REQUEST_ATTRIBUTE) || "{}");
    } catch (_error) {
      request = null;
    }
    if (!request?.id) return;
    if (request.action === "resume") {
      resumeAnswerTimer();
      respond(TIMER_RESPONSE_ATTRIBUTE, TIMER_RESPONSE_EVENT, { id: request.id, ok: true, action: "resume" });
      return;
    }
    const hasSubmitAns = answerTimerStopped
      ? typeof rawSubmitAns === "function"
      : (typeof globalThis.submitAns === "function" && globalThis.submitAns !== blockedSubmitAns);
    const detected = hasSubmitAns
      || typeof globalThis.setRemainingTime === "function"
      || typeof globalThis.remainingTestSec === "number"
      || Boolean(document.querySelector("[id$='dispTestTime']"));
    neutralizeAnswerTimer();
    if (!timerKeeper) timerKeeper = setInterval(neutralizeAnswerTimer, 200);
    if (!timerObserver && document.documentElement) {
      timerObserver = new MutationObserver(() => {
        if (answerTimerStopped) neutralizeAnswerTimer();
      });
      timerObserver.observe(document.documentElement, { childList: true, subtree: true });
    }
    respond(TIMER_RESPONSE_ATTRIBUTE, TIMER_RESPONSE_EVENT, {
      id: request.id,
      ok: detected,
      detected,
      stopped: detected
    });
  }

  installSubmitAnsTrap();

  // テスト画面 (Jga00703 等) での選択・コピペ・右クリック禁止を解除する。
  // data-unipa-allow-test-copy="true" のあいだだけ有効化し、OFF 時は即座に元の公式動作へ戻す。
  // selectors.js が data-unipa-test-answer-root へ正規セレクタを設定する。
  const testCopyRootSelector = () => document.documentElement?.dataset?.unipaTestAnswerRoot || "";
  const COPY_BLOCK_ATTRS = ["oncopy", "oncut", "onpaste", "ondrop", "oncontextmenu", "onselectstart", "ondragstart"];
  const rawCopyHandlers = {
    stopCopyPasteCut: null,
    removeClipboardData: null,
    stopPrntScr: null
  };
  let copyCleanupScheduled = false;

  function noopCopyGuard() {}

  function isTestCopyPage() {
    if (/\/jga007\//i.test(String(location?.pathname || ""))) return true;
    if (typeof rawCopyHandlers.stopCopyPasteCut === "function" || typeof rawCopyHandlers.removeClipboardData === "function") {
      return true;
    }
    const rootSelector = testCopyRootSelector();
    return Boolean(rootSelector && document.querySelector?.(rootSelector));
  }

  function isTestCopyUnlockActive() {
    return document.documentElement?.dataset?.unipaAllowTestCopy === "true" && isTestCopyPage();
  }

  function installCopyBypassTrap(name) {
    const desc = Object.getOwnPropertyDescriptor(globalThis, name);
    if (desc && desc.get?._unipaCopyTrap === name) return;
    if (desc && desc.configurable === false) return;
    try {
      if (typeof globalThis[name] === "function" && globalThis[name] !== noopCopyGuard) {
        rawCopyHandlers[name] = globalThis[name];
      }
      const getter = function () {
        return isTestCopyUnlockActive() ? noopCopyGuard : rawCopyHandlers[name];
      };
      getter._unipaCopyTrap = name;
      Object.defineProperty(globalThis, name, {
        configurable: true,
        enumerable: true,
        get: getter,
        set(fn) {
          if (typeof fn === "function" && fn !== noopCopyGuard) rawCopyHandlers[name] = fn;
          else if (fn == null) rawCopyHandlers[name] = fn;
        }
      });
    } catch (_error) {}
  }

  const savedCopyAttrs = new WeakMap();
  const modifiedCopyNodes = new Set();

  function cleanupTestCopyRestrictions() {
    copyCleanupScheduled = false;
    if (!isTestCopyUnlockActive()) {
      restoreTestCopyRestrictions();
      return;
    }
    try {
      document.querySelectorAll(COPY_BLOCK_ATTRS.map((attr) => `[${attr}]`).join(", ")).forEach((node) => {
        let stash = savedCopyAttrs.get(node);
        COPY_BLOCK_ATTRS.forEach((attr) => {
          if (node.hasAttribute(attr)) {
            if (!stash) {
              stash = {};
              savedCopyAttrs.set(node, stash);
            }
            if (!(attr in stash)) stash[attr] = node.getAttribute(attr);
            modifiedCopyNodes.add(node);
            node.removeAttribute(attr);
          }
        });
      });
    } catch (_error) {}
  }

  function restoreTestCopyRestrictions() {
    if (!modifiedCopyNodes.size) return;
    for (const node of Array.from(modifiedCopyNodes)) {
      const stash = savedCopyAttrs.get(node);
      if (stash && node?.isConnected) {
        Object.entries(stash).forEach(([attr, val]) => {
          try {
            if (!node.hasAttribute(attr)) node.setAttribute(attr, val);
          } catch (_error) {}
        });
      }
      savedCopyAttrs.delete(node);
      modifiedCopyNodes.delete(node);
    }
  }

  function scheduleCopyCleanup() {
    if (copyCleanupScheduled) return;
    copyCleanupScheduled = true;
    queueMicrotask(cleanupTestCopyRestrictions);
  }

  ["stopCopyPasteCut", "removeClipboardData", "stopPrntScr"].forEach(installCopyBypassTrap);

  ["copy", "cut", "paste", "drop", "contextmenu", "selectstart", "dragstart"].forEach((eventName) => {
    window.addEventListener(eventName, (event) => {
      if (!isTestCopyUnlockActive()) return;
      if (eventName === "drop" && event.target?.closest?.(".ui-fileupload, input[type='file']")) return;
      event.stopImmediatePropagation();
    }, true);
  });

  if (document.documentElement) {
    new MutationObserver((mutations) => {
      if (!isTestCopyUnlockActive()) {
        if (mutations.some((m) => m.attributeName === "data-unipa-allow-test-copy")) {
          restoreTestCopyRestrictions();
        }
        return;
      }
      const shouldClean = mutations.some((m) =>
        m.type === "attributes" || Array.from(m.addedNodes || []).some((n) => n.nodeType === 1)
      );
      if (shouldClean) scheduleCopyCleanup();
    }).observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-unipa-allow-test-copy", ...COPY_BLOCK_ATTRS]
    });
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", cleanupTestCopyRestrictions, { once: true });
  } else {
    cleanupTestCopyRestrictions();
  }
  window.addEventListener("load", () => setTimeout(cleanupTestCopyRestrictions, 0), { once: true });

  // 公式ページ (アンケート画面) のスクリプト読み込み順で出る
  // 「PrimeFaces が null のまま ajax を呼ぶ」TypeError は、公式側の不備で
  // 自動更新の巡回自体は妨げない。コンソールだけ出さない (他のエラーは通常どおり残る)。
  window.addEventListener("error", (event) => {
    const message = String(event?.message || "");
    if (!/reading 'ajax'/.test(message)) return;
    if (!/null/.test(message)) return;
    event.preventDefault();
  }, true);

  document.addEventListener(REQUEST_EVENT, handleRequest);
  document.addEventListener(SESSION_REQUEST_EVENT, handleSessionRequest);
  document.addEventListener(TIMER_REQUEST_EVENT, handleTimerRequest);
})();
