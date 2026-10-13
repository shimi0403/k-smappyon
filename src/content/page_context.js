(function () {
  const namespace = globalThis.UnipaExt || {};

  const REQUEST_EVENT = "unipa-ui-helper:navigate-request";
  const RESPONSE_EVENT = "unipa-ui-helper:navigate-response";
  const REQUEST_ATTRIBUTE = "data-unipa-navigation-request";
  const RESPONSE_ATTRIBUTE = "data-unipa-navigation-response";

  let navigationLockedUntil = 0;

  const ROUTES = {
    login: { label: "ログイン", menuLabels: [] },
    portal: { label: "ホーム", menuLabels: ["TOP", "ホーム"] },
    questionnaires: { label: "アンケート一覧", menuLabels: ["アンケート回答"] },
    assignment: { label: "課題提出", menuLabels: ["課題提出", "課題一覧"] },
    attendance: { label: "出欠状況", menuLabels: ["学生出欠状況確認", "出欠状況確認"] },
    lottery: { label: "抽選希望登録", menuLabels: ["抽選希望登録"] },
    grades: { label: "成績照会", menuLabels: ["成績照会"] },
    timetable: { label: "時間割", menuLabels: ["学生時間割表"] },
    bulletin: { label: "掲示板", menuLabels: ["掲示板"] },
    profile: { label: "クラスプロファイル", menuLabels: ["クラスプロファイル", "クラスプロファイルトップ"] },
    unknown: { label: "K-SMAPYⅡ", menuLabels: [] }
  };

  function normalize(value) {
    return String(value || "").replace(/[\s　]+/g, " ").trim();
  }

  function isProfileCourseDetail(root) {
    try {
      if (!root?.querySelector?.(".enqHeaderGrid")) return false;
      const courseEl = root.querySelector?.(".cpTopArea .cpTgtName");
      if (!courseEl) return false;
      const raw = String(courseEl.textContent || "").replace(/[\s　]+/g, " ").trim();
      if (!raw || /K-SMAPY|TOP|ホーム/.test(raw)) return false;
      return true;
    } catch (_error) {
      return false;
    }
  }

  function detectPageType(root = document) {
    if (root.getElementById && root.getElementById("loginForm")) return "login";
    // 科目表示 (科目名+回答対象同居) はプロファイル扱い。TOP復帰なしで科目間を直移動する。
    if (isProfileCourseDetail(root)) return "profile";
    if (root.querySelector && root.querySelector(".enqHeaderGrid")) return "questionnaires";
    if (root.querySelector && root.querySelector("[id*='kdiTstAccordion'] .singleTable, .singleTable [id*='tstContent'], .ui-fileupload")) return "assignment";
    if (root.querySelector && root.querySelector(".attendanceInfo")) return "attendance";
    if (root.querySelector && root.querySelector(".yobiContArea, .jugyoListArea")) return "profile";
    if (root.getElementById && (root.getElementById("mainWrapBottomPortal") || root.getElementById("portalLessonList"))) return "portal";

    const breadcrumb = normalize(root.querySelector?.(".ui-breadcrumb, [id*='breadCrumb']")?.textContent);
    const heading = normalize([
      root.documentElement?.dataset?.unipaFunctionHeaderText,
      root.querySelector?.("#funcHeader, #funcContent h1, #funcContent h2, #funcContent .ui-panel-title")?.textContent,
      root.title
    ].filter(Boolean).join(" "));
    const descriptor = `${breadcrumb} ${heading}`;
    if (/アンケート|授業評価/.test(descriptor)) return "questionnaires";
    if (/抽選/.test(descriptor)) return "lottery";
    if (/課題提出|課題一覧|課題内容/.test(descriptor)) return "assignment";
    if (/出欠状況|出席状況/.test(descriptor)) return "attendance";
    if (/成績照会/.test(descriptor)) return "grades";
    if (/時間割/.test(descriptor)) return "timetable";
    if (/掲示/.test(descriptor)) return "bulletin";
    return "unknown";
  }

  function getContext() {
    const route = detectPageType();
    const title = namespace.selectors?.getPageTitle?.() || document.title || ROUTES[route].label;
    return {
      route,
      label: ROUTES[route]?.label || ROUTES.unknown.label,
      title: route === "unknown" ? normalize(title) : (ROUTES[route]?.label || normalize(title)),
      pathname: location.pathname,
      origin: location.origin,
      detectedAt: new Date().toISOString()
    };
  }

  function markDocument() {
    const context = getContext();
    document.documentElement.classList.add("unipa-ext-active");
    document.documentElement.dataset.unipaPage = context.route;
    return context;
  }

  function isExtensionControl(element) {
    return Boolean(element?.closest?.("#unipa-learning-dashboard, #custom-unipa-questionnaire-panel, [data-unipa-extension='true'], [id^='unipa-ui-helper-']"));
  }

  function isUsableControl(element) {
    if (!element || element.disabled || isExtensionControl(element)) return false;
    let current = element;
    while (current && current.nodeType === Node.ELEMENT_NODE) {
      const style = getComputedStyle(current);
      if (style.display === "none" || style.visibility === "hidden") return false;
      current = current.parentElement;
    }
    return true;
  }

  function getControlText(element) {
    const nested = element?.querySelector?.(".ui-button-text, .ui-menuitem-text");
    return normalize(nested?.textContent || element?.innerText || element?.textContent || element?.value || element?.title);
  }

  function findControlByText(labels, root = document, options = {}) {
    const targets = labels.map(normalize).filter(Boolean);
    if (!targets.length) return null;
    const controls = Array.from(root.querySelectorAll("#funcHeader button, #funcHeader a, #menu a.ui-menuitem-link, button, a, input[type='submit'], input[type='button']"));
    const candidates = controls.map((element) => {
      if (isExtensionControl(element)) return { element, score: -1 };
      const text = getControlText(element);
      const exact = targets.findIndex((label) => text === label);
      const partial = targets.findIndex((label) => text.includes(label));
      if (exact < 0 && partial < 0) return { element, score: -1 };
      let score = exact >= 0 ? 1000 - exact : 700 - partial;
      if (isUsableControl(element)) score += 250;
      if (element.matches("#funcHeader button, #funcHeader a")) score += 160;
      if (element.matches("button.ui-button, input[type='submit'], input[type='button']")) score += 60;
      return { element, score };
    }).filter((candidate) => candidate.score >= 0)
      .sort((left, right) => right.score - left.score);

    if (options.visibleOnly) return candidates.find((candidate) => isUsableControl(candidate.element))?.element || null;
    return candidates[0]?.element || null;
  }

  // menuid対応表 (HAR実測値 + 実行時学習で拡充)。メニュー改名・表記ゆれに強い。
  const MENU_IDS = {
    questionnaires: "0_1_0_0",
    attendance: "3_1_0_0"
  };
  // 同一文書内の再解決を省略する
  const menuidCache = new Map();

  function extractMenuid(onclick) {
    const text = String(onclick || "");
    let match = text.match(/menuid['"]?\s*,\s*value\s*:\s*['"]([\d_]+)['"]/);
    if (match) return match[1];
    match = text.match(/menuid=([\d_]+)/);
    return match ? match[1] : "";
  }

  // メニューDOMから menuid を学習し、保存済み対応表を拡充する
  async function learnMenuIds(stored) {
    const map = { ...(stored || {}) };
    let updated = false;
    for (const [route, config] of Object.entries(ROUTES)) {
      if (map[route] || !(config.menuLabels || []).length) continue;
      const control = findControlByText(config.menuLabels);
      const menuid = control ? extractMenuid(control.getAttribute?.("onclick")) : "";
      if (menuid) {
        map[route] = menuid;
        updated = true;
      }
    }
    if (updated) {
      try {
        const key = namespace.constants.storageKeys.menuMap;
        await namespace.storage.write({ [key]: map });
      } catch (_error) {}
    }
    return map;
  }

  async function resolveMenuid(route) {
    if (MENU_IDS[route]) return MENU_IDS[route];
    if (menuidCache.has(route)) return menuidCache.get(route);
    try {
      const key = namespace.constants.storageKeys.menuMap;
      const result = await namespace.storage.read(key);
      const map = await learnMenuIds(result[key] || {});
      const menuid = map[route] || "";
      if (menuid) menuidCache.set(route, menuid);
      return menuid;
    } catch (_error) {
      return "";
    }
  }
  function directRouteControl(route) {
    if (route !== "portal") return null;
    return document.querySelector("#headerForm > header > a:first-child, #headerForm\\:logo, button[id$=':logo']");
  }

  function fallbackActivate(route) {
    const config = ROUTES[route];
    if (!config) return { ok: false, reason: "unknown-route" };
    const control = directRouteControl(route) || findControlByText(config.menuLabels);
    if (!control) return { ok: false, reason: "control-not-found" };
    try {
      if (isUsableControl(control)) control.scrollIntoView({ block: "center", behavior: "auto" });
      control.click();
      return { ok: true, mode: "isolated-fallback", label: getControlText(control) };
    } catch (error) {
      return { ok: false, reason: "click-failed", detail: error?.message || String(error) };
    }
  }

  function activateRoute(route) {
    const now = Date.now();
    if (now < navigationLockedUntil) {
      return Promise.resolve({ ok: false, reason: "navigation-in-progress" });
    }

    const config = ROUTES[route];
    if (!config || (!config.menuLabels.length && route !== "portal")) {
      return Promise.resolve({ ok: false, reason: "unknown-route" });
    }

    // JSF/PrimeFaces screens can invalidate the current view when the same
    // navigation command is submitted twice. Acquire the lock before any
    // asynchronous work so double-clicks and popup actions share
    // the same protection.
    navigationLockedUntil = now + 600;

    // file:// and local test pages do not load the MAIN-world bridge.
    if (!location.hostname.endsWith("kokugakuin.ac.jp")) {
      return Promise.resolve(fallbackActivate(route));
    }

    const requestId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
    const root = document.documentElement;
    if (!root) return Promise.resolve({ ok: false, reason: "document-unavailable" });

    return new Promise((resolve) => {
      let settled = false;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        document.removeEventListener(RESPONSE_EVENT, onResponse);
        resolve(result);
      };
      const onResponse = () => {
        let response = null;
        try {
          response = JSON.parse(root.getAttribute(RESPONSE_ATTRIBUTE) || "null");
        } catch (_error) {
          response = null;
        }
        if (response?.id === requestId) finish(response);
      };
      const timeout = setTimeout(() => finish(fallbackActivate(route)), 500);
      document.addEventListener(RESPONSE_EVENT, onResponse);
      // menuid判明時は番号指定遷移 (非同期解決後に送信)
      resolveMenuid(route).then((menuid) => {
        if (settled) return;
        const payload = { id: requestId, route };
        if (/^[\d_]+$/.test(menuid || "")) payload.menuid = menuid;
        root.setAttribute(REQUEST_ATTRIBUTE, JSON.stringify(payload));
        document.dispatchEvent(new Event(REQUEST_EVENT));
      }).catch(() => {
        if (settled) return;
        root.setAttribute(REQUEST_ATTRIBUTE, JSON.stringify({ id: requestId, route }));
        document.dispatchEvent(new Event(REQUEST_EVENT));
      });
    });
  }

  namespace.pageContext = {
    ROUTES,
    detectPageType,
    markDocument,
    findControlByText,
    activateRoute
  };
  globalThis.UnipaExt = namespace;
})();
