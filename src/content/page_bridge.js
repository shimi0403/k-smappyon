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
  let originalTimerFns = null;

  // 属性値は "true" / "shortcut-tab" 等が混在するため値指定せず自前UIを排除する。
  const EXTENSION_ROOT_SELECTOR = "#unipa-learning-dashboard, #custom-unipa-questionnaire-panel, [data-unipa-extension], [id^='unipa-ui-helper-']";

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

  function submitJsfFallback(control) {    const command = control.getAttribute?.("data-pfconfirmcommand") || "";
    const params = parsePrimeFacesParams(command);
    const form = control.closest?.("form") || document.getElementById("menuForm") || document.getElementById("headerForm") || document.getElementById("functionHeaderForm");
    if (!form) return false;

    const temporary = [];
    Object.entries(params).forEach(([name, value]) => {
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

  // menuid指定の画面遷移 (HAR実測: FULL POST + menuForm:mainMenu_menuid)。
  // ラベル探しより堅牢。フォーム内のViewState・トークンは生DOMの値を使う。
  function submitMenuid(menuid) {
    if (!/^[\d_]+$/.test(String(menuid || ""))) return false;
    const form = document.getElementById("menuForm");
    if (!form) return false;
    const params = {
      "menuForm:mainMenu": "menuForm:mainMenu",
      "menuForm:mainMenu_menuid": String(menuid),
      "rx.sync.source": "menuForm:mainMenu"
    };
    const temporary = [];
    Object.entries(params).forEach(([name, value]) => {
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
    navigationLockedUntil = now + 3200;

    if (request.menuid) {
      const ok = submitMenuid(request.menuid);
      respond(RESPONSE_ATTRIBUTE, RESPONSE_EVENT, {
        id: request.id, route: request.route, ok,
        ...(ok ? { mode: "menuid" } : { reason: "menuid-submit-failed" })
      });
      return;
    }
    const result = activateControl(findOfficialControl(request.route));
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

    const officialPoll = globalThis.asyncResultNoticePoll;
    if (typeof officialPoll !== "function") {
      respond(SESSION_RESPONSE_ATTRIBUTE, SESSION_RESPONSE_EVENT, { id: request.id, ok: true, state: "待機", method: "公式通知確認", detail: "この画面には安全に利用できる公式の通知確認処理がありません。" });
      return;
    }

    try {
      officialPoll();
      respond(SESSION_RESPONSE_ATTRIBUTE, SESSION_RESPONSE_EVENT, { id: request.id, ok: true, state: "維持", method: "公式通知確認", detail: "K-SMAPYⅡが元から備える通知確認通信を使用しました。" });
    } catch (error) {
      respond(SESSION_RESPONSE_ATTRIBUTE, SESSION_RESPONSE_EVENT, { id: request.id, ok: false, state: "失敗", method: "公式通知確認", detail: error?.message || String(error) });
    }
  }

  // 回答時間制限タイマー (Jga00703.xhtml の setRemainingTime/removeTime) を停止する。
  // ページ側のグローバル関数を無効化し、実行中の interval も clear する。
  // AJAX再描画で関数が再定義された場合に備えて定期確認で無効化を維持する。
  // 停止を解除できるよう、元の関数は控えておく (resume アクション用)。
  function neutralizeAnswerTimer() {
    const win = globalThis;
    try {
      if (win.interval) {
        clearInterval(win.interval);
        win.interval = null;
      }
    } catch (_error) {}
    const noop = function () {};
    ["setRemainingTime", "removeTime", "addTime", "dispTestTime"].forEach((name) => {
      try {
        if (typeof win[name] === "function") {
          if (!originalTimerFns) originalTimerFns = {};
          if (!originalTimerFns[name]) originalTimerFns[name] = win[name];
          win[name] = noop;
        }
      } catch (_error) {}
    });
  }

  // 停止を取り消す (設定をOFFにしたときなど)。
  function resumeAnswerTimer() {
    const win = globalThis;
    if (timerKeeper) {
      clearInterval(timerKeeper);
      timerKeeper = null;
    }
    if (originalTimerFns) {
      Object.entries(originalTimerFns).forEach(([name, fn]) => {
        try { win[name] = fn; } catch (_error) {}
      });
      originalTimerFns = null;
    }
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
    const detected = typeof globalThis.setRemainingTime === "function"
      || typeof globalThis.remainingTestSec === "number";
    neutralizeAnswerTimer();
    if (!timerKeeper) timerKeeper = setInterval(neutralizeAnswerTimer, 200);
    respond(TIMER_RESPONSE_ATTRIBUTE, TIMER_RESPONSE_EVENT, {
      id: request.id,
      ok: detected,
      detected,
      stopped: detected
    });
  }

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
