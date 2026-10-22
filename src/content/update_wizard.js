(function () {
  "use strict";

  const namespace = globalThis.UnipaExt || {};
  const WIZARD_ID = "unipa-update-wizard";
  const TOKEN_KEY = "unipa.update.wizard.tab-token";
  const ALL_STEPS = [
    { route: "questionnaires", label: "アンケート", settingKey: "wizardShowQuestionnaires" },
    { route: "profile", label: "クラスプロファイル", settingKey: "wizardShowProfile" },
    { route: "portal", label: "ホーム", settingKey: "wizardShowPortal" }
  ];
  const STEPS = ALL_STEPS.map(({ route, label }) => ({ route, label }));
  let scanTimer = null;
  let autoAdvanceTimer = null;
  let transitionPending = false;
  const SCAN_DELAY_MS = 0;
  const AUTO_ADVANCE_DELAY_MS = 250;
  // セッション切れで自動確認をやり直す上限
  const SESSION_RETRY_LIMIT = 2;
  const TRANSITION_UNLOCK_MS = 600;
  const NAVIGATE_TIMEOUT_MS = 3000;
  const FRESH_CACHE_MS = 10 * 60 * 1000;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function button(text, className, handler) {
    const node = el("button", className, text);
    node.type = "button";
    node.addEventListener("click", handler);
    return node;
  }

  function tabToken() {
    let token = sessionStorage.getItem(TOKEN_KEY);
    if (!token) {
      token = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
      sessionStorage.setItem(TOKEN_KEY, token);
    }
    return token;
  }

  // 保存済みstepsから出欠 (廃止手順) を除く。stepIndexが旧配列の位置のまま残っている
  // ため、route照合で是正する (attendance位置の残留stateでportalを飛び越えない)。
  function normalizeStateSteps(state) {
    if (!state || !Array.isArray(state.steps) || !state.steps.some((step) => step?.route === "attendance")) return state;
    const original = state.steps;
    const index = Math.min(original.length - 1, Math.max(0, Number(state.stepIndex) || 0));
    const route = original[index]?.route;
    const filtered = state.steps = original.filter((step) => step?.route !== "attendance");
    if (route && route !== "attendance") {
      const nextIndex = filtered.findIndex((step) => step?.route === route);
      state.stepIndex = nextIndex >= 0 ? nextIndex : 0;
    } else {
      state.stepIndex = Math.min(filtered.length - 1, index);
    }
    return state;
  }

  async function readState() {
    const key = namespace.constants.storageKeys.updateWizard;
    const result = await namespace.storage.read(key);
    return normalizeStateSteps(result[key] || null);
  }

  function wait(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  // ログイン画面 (セッション切れ) にいる間は自動ログインの完了を待つ。
  // セッションが死んだまま巡回を始めると POST が失効してエラー画面になり、
  // そのまま自動確認が中止されるため、開始前に落ち着かせる。
  // セッションの生死を「遷移なし」で判定する。
  // 失効しているとき、公式のリソース要求はエラーHTML(XHTML) を返すので、
  // 応答のContent-Type で判定できる (ページ移動はしないのでログイン画面には飛ばない)。
  async function sessionAlive() {
    try {
      const res = await fetch("/uprx/javax.faces.resource/primefaces.js.xhtml?ln=primefaces&v=X.X", {
        credentials: "include",
        cache: "no-store"
      });
      if (!res.ok) return false;
      const type = String(res.headers.get("content-type") || "").toLowerCase();
      return !/xhtml|html/.test(type);
    } catch (_error) {
      return true; // 判定できない場合は従来動作 (諦めて巡回を試す)
    }
  }

  // ログイン画面 (/uprx/) を経由してセッションを確定させる。
  // セッションが有効ならポータルへ戻 landing、有効期限内ならログイン画面のまま
  // 自動ログイン (拡張の自動ログイン) が働く。
  // 失効したまま巡回すると各ページのリソースが失効して壊れ、エラー画面になる。
  function relogin() {
    try {
      location.href = "/uprx/";
    } catch (_error) {}
  }

  async function waitForLoginSettled(timeoutMs = 30000) {
    const started = Date.now();
    let sawLogin = false;
    while (Date.now() - started < timeoutMs) {
      const route = namespace.pageContext?.detectPageType?.() || document.documentElement?.dataset?.unipaPage || "";
      if (route === "login") sawLogin = true;
      else if (sawLogin) return true;
      else if (route) return true;
      await wait(500);
    }
    return false;
  }

  // 遷移ロックは取得した側だけが解放する。複数回の解放で二重遷移を防ぐ。
  function lockTransition() {
    if (transitionPending) return false;
    transitionPending = true;
    return true;
  }

  function unlockTransitionLater() {
    setTimeout(() => { transitionPending = false; }, TRANSITION_UNLOCK_MS);
  }

  function unlockTransition() {
    transitionPending = false;
  }

  async function writeState(state) {
    const key = namespace.constants.storageKeys.updateWizard;
    await namespace.storage.write({ [key]: state });
    return state;
  }

  function stepsOf(state) {
    if (Array.isArray(state?.steps) && state.steps.length) return state.steps.filter((step) => step?.route !== "attendance");
    return STEPS;
  }

  function currentStep(state) {
    const steps = stepsOf(state);
    return steps[Math.min(steps.length - 1, Math.max(0, Number(state?.stepIndex) || 0))];
  }

  async function resolveSteps() {
    try {
      const settings = await namespace.storage?.getSettings?.();
      const filtered = ALL_STEPS.filter((step) => settings?.[step.settingKey] !== false);
      return { steps: filtered, settings };
    } catch (_error) {
      return { steps: [...STEPS], settings: null };
    }
  }

  async function scanCurrentPage(state) {
    if (!state || state.tabToken !== tabToken()) return state;
    // 完了・停止済みの書込で復活させない (完了パネル後のゾンビ化防止)
    if (state.active === false) return state;
    try {
      const rescan = namespace.deadlineDashboard?.rescan?.();
      if (rescan?.catch) rescan.catch(() => null);
    } catch (_error) {
      // rescanは裏で継続し、完了記録を先に保存する
    }
    const route = namespace.pageContext?.detectPageType?.() || "unknown";
    const completed = { ...(state.completed || {}), [route]: new Date().toISOString() };
    return writeState({ ...state, completed, updatedAt: new Date().toISOString() });
  }

  async function navigateExpected(state, deadline = Date.now() + NAVIGATE_TIMEOUT_MS) {
    if (transitionPending) {
      if (Date.now() > deadline) return false;
      await wait(TRANSITION_UNLOCK_MS);
      const fresh = await readState().catch(() => null);
      return navigateExpected(fresh || state, deadline);
    }
    const step = currentStep(state);
    if (!step) return false;
    if (!lockTransition()) return false;
    let ownsLock = true;
    try {
      const stepIndex = Number(state.stepIndex || 0);
      const current = namespace.pageContext?.detectPageType?.() || "unknown";
      // 目的のページに既にいる場合は到達扱い。再遷移しない (クラスプロファイル滞在中の
      // 「移動できないため次へ進みます」誤表示の防止)。
      if (current === step.route) {
        if (step.route === "profile") {
          // クラスプロファイル滞在時は通常進行ではなく科目巡回を回す
          await finishProfileTick(state).catch(() => null);
          return true;
        }
        render(state, `「${step.label}」は表示中です。次へ進みます。`);
        setTimeout(() => next(state).catch(() => null), AUTO_ADVANCE_DELAY_MS);
        return true;
      }
      // 移動直後の同一手順で対象リンクがある場合は到達扱いとし、再送信せず次へ進む。
      // (未検出画面での再読み込み連打が「別の画面で操作されました」エラーの原因になるため)
      const labels = namespace.pageContext?.ROUTES?.[step.route]?.menuLabels || [];
      if (current === "unknown" && labels.length &&
          state.lastNavIndex === stepIndex && Date.now() - Number(state.lastNavAt || 0) < 60000 &&
          namespace.pageContext?.findControlByText?.(labels)) {
        render(state, `「${step.label}」に到達したため次へ進みます。`);
        setTimeout(() => next(state).catch(() => null), AUTO_ADVANCE_DELAY_MS);
        return true;
      }
      // クラスプロファイル: ホームのカードボタン直行。他画面からは直行POST (確保時)、
      // 失敗時はホーム経由 (gotoProfileSmartがフォールバック)。
      if (step.route === "profile" && current !== "portal") {
        render(state, "クラスプロファイルへ移動します。");
        const result = await gotoProfileSmart(state, async (patch) => {
          await writeState({ ...state, ...patch, updatedAt: new Date().toISOString() });
        });
        return Boolean(result?.ok);
      }
      const result = await namespace.pageContext?.activateRoute?.(step.route);
      if (result?.reason === "navigation-in-progress" && Date.now() < deadline) {
        // 次の試行へロックを引き継ぐため、ここで同期的に解放する
        ownsLock = false;
        unlockTransition();
        await wait(TRANSITION_UNLOCK_MS);
        const fresh = await readState().catch(() => null);
        return navigateExpected(fresh || state, deadline);
      }
      if (!result?.ok && result?.reason !== "navigation-in-progress") {
        render(state, `「${step.label}」へ移動できないため次へ進みます。`, true);
        setTimeout(() => next(state).catch(() => null), AUTO_ADVANCE_DELAY_MS);
      }
      return Boolean(result?.ok);
    } finally {
      if (ownsLock) unlockTransitionLater();
    }
  }

  async function isFreshStep(route) {
    try {
      const keys = namespace.constants.storageKeys;
      const key = route === "questionnaires" ? keys.questionnaireEntries : null;
      if (!key) return false;
      const result = await namespace.storage.read(key);
      const fetchedAt = Date.parse(result?.[key]?.fetchedAt || "");
      return Number.isFinite(fetchedAt) && Date.now() - fetchedAt < FRESH_CACHE_MS;
    } catch (_error) {
      return false;
    }
  }

  async function skipFreshSteps(state) {
    // 手動更新はキャッシュの新鮮さに関わらず必ず訪問する。
    // 新鮮スキップはログイン直後の自動確認のみに適用する。
    const allowFreshSkip = state?.source === "automatic-login";
    let current = state;
    while (current?.active) {
      const step = currentStep(current);
      const steps = stepsOf(current);
      if (!step) break;
      if (step.route === "portal") break;
      if (current.completed?.[step.route]) {
        const nextIndex = Math.min(steps.length, (Number(current.stepIndex) || 0) + 1);
        if (nextIndex >= steps.length) break;
        current = await writeState({ ...current, stepIndex: nextIndex, updatedAt: new Date().toISOString() });
        continue;
      }
      if (!allowFreshSkip) break;
      if (!(await isFreshStep(step.route))) break;
      const nextIndex = Math.min(steps.length, (Number(current.stepIndex) || 0) + 1);
      current = await writeState({ ...current, stepIndex: nextIndex, updatedAt: new Date().toISOString() });
    }
    return current;
  }

  async function next(state) {
    if (!state?.active) {
      namespace.utils.debugLog?.("wizard", "次へ抑止", { reason: "inactive" });
      return;
    }
    if (transitionPending) {
      namespace.utils.debugLog?.("wizard", "次へ待機", { reason: "遷移中" });
      setTimeout(() => readState().then((fresh) => next(fresh || state)).catch(() => null), TRANSITION_UNLOCK_MS);
      return;
    }
    // ロック取得失敗は再試行する (戻り値無視の二重進行を防ぐ)
    if (!lockTransition()) {
      namespace.utils.debugLog?.("wizard", "次へ待機", { reason: "遷移中" });
      setTimeout(() => readState().then((fresh) => next(fresh || state)).catch(() => null), TRANSITION_UNLOCK_MS);
      return;
    }
    let ownsLock = true;
    try {
      const steps = stepsOf(state);
      // 並行next()の二重進行を抑止。読直しで他者が進行済みなら何もしない。
      const myIndex = Number(state.stepIndex || 0);
      const freshCheck = await readState().catch(() => null);
      if (freshCheck && freshCheck.tabToken === tabToken() && Number(freshCheck.stepIndex || 0) !== myIndex) {
        namespace.utils.debugLog?.("wizard", "次へ抑止", { reason: "進行済み", myIndex, current: freshCheck.stepIndex });
        return;
      }
      namespace.utils.debugLog?.("wizard", "次へ", { stepIndex: state?.stepIndex, steps: steps.map((s) => s.route), completed: Object.keys(state?.completed || {}), build: namespace.build });
      const route = namespace.pageContext?.detectPageType?.() || "unknown";
      const scanned = route === currentStep(state)?.route ? await scanCurrentPage(state) : state;
      // 書込直前に再検証。待機中に他者が進行・完了していたら何もしない (二重完了防止)。
      const verify = await readState().catch(() => null);
      if (verify && verify.tabToken === tabToken() &&
          (Number(verify.stepIndex || 0) !== myIndex || verify.active === false)) {
        namespace.utils.debugLog?.("wizard", "次へ抑止", { reason: "確定前進行", myIndex, current: verify.stepIndex });
        return;
      }
      const nextIndex = Math.min(steps.length, (Number(scanned.stepIndex) || 0) + 1);
      if (nextIndex >= steps.length) {
        try {
          clearActiveFlag();
          await writeState({ ...scanned, active: false, finishedAt: new Date().toISOString(), stepIndex: steps.length });
          const verify = await readState().catch(() => null);
          namespace.utils.debugLog?.("wizard", "完了", { persisted: verify?.active === false });
        } catch (error) {
          namespace.utils.debugLog?.("wizard", "完了失敗", { message: error?.message || String(error) });
          throw error;
        }
        renderComplete(steps);
        return;
      }
      const nextState = await writeState({ ...scanned, stepIndex: nextIndex, updatedAt: new Date().toISOString() });
      const advanced = await skipFreshSteps(nextState);
      render(advanced, `${currentStep(advanced).label}画面へ移動します。`);
      // ロックを navigateExpected へ受け渡す（以降は对方が解放する）
      ownsLock = false;
      unlockTransition();
      await navigateExpected(advanced);
    } finally {
      if (ownsLock && transitionPending) unlockTransition();
    }
  }

  const ACTIVE_FLAG = "unipa.update.wizard.active";
  function markActiveFlag() {
    try {
      sessionStorage.setItem(ACTIVE_FLAG, "1");
    } catch (_error) {}
    try {
      // 案内中はUI倍率のzoomをCSS側で無効化する (適用中のグワつき防止)
      document.documentElement.dataset.unipaWizardActive = "true";
    } catch (_error) {}
  }
  function clearActiveFlag() {
    try {
      sessionStorage.removeItem(ACTIVE_FLAG);
    } catch (_error) {}
    try {
      delete document.documentElement.dataset.unipaWizardActive;
    } catch (_error) {}
  }

  async function stop() {
    clearActiveFlag();
    const state = await readState();
    if (state) await writeState({ ...state, active: false, stoppedAt: new Date().toISOString() });
    clearTimeout(autoAdvanceTimer);
    clearTimeout(scanTimer);
    document.getElementById(WIZARD_ID)?.remove();
  }

  function progressText(state) {
    const steps = stepsOf(state);
    const index = Math.min(steps.length - 1, Math.max(0, Number(state?.stepIndex) || 0));
    return `${index + 1} / ${steps.length}`;
  }

  function renderComplete(steps = STEPS) {
    document.getElementById(WIZARD_ID)?.remove();
    const root = el("aside", "unipa-update-wizard is-complete");
    root.id = WIZARD_ID;
    root.dataset.unipaExtension = "true";
    root.setAttribute("role", "status");
    const body = el("div", "unipa-update-wizard__body");
    const names = steps.map((step) => step.label).join("・");
    body.append(el("strong", "", "更新確認が完了しました"), el("p", "", names ? `${names}を同じタブで順番に確認しました。` : "確認が完了しました。"));
    root.append(body, button("閉じる", "unipa-update-wizard__button", () => root.remove()));
    document.body.append(root);
    // 完了パネルは自動で閉じる (クリック不要)。2秒表示。
    window.setTimeout(() => {
      try {
        document.getElementById(WIZARD_ID)?.remove();
      } catch (_error) {}
    }, 2000);
  }

  function render(state, message = "", error = false) {
    document.getElementById(WIZARD_ID)?.remove();
    if (!state?.active || state.tabToken !== tabToken()) return;
    const step = currentStep(state);
    const route = namespace.pageContext?.detectPageType?.() || "unknown";
    const matched = route === step.route;
    const root = el("aside", `unipa-update-wizard${error ? " is-error" : ""}`);
    root.id = WIZARD_ID;
    root.dataset.unipaExtension = "true";
    root.setAttribute("aria-label", "更新ウィザード");

    const body = el("div", "unipa-update-wizard__body");
    const heading = el("div", "unipa-update-wizard__heading");
    heading.append(el("strong", "", `更新ウィザード：${step.label}`), el("span", "", progressText(state)));
    body.append(heading, el("p", "", message || (matched ? "この画面を確認してから「次へ」を押してください。" : `${step.label}画面へ移動して確認します。`)));

    const actions = el("div", "unipa-update-wizard__actions");
    const steps = stepsOf(state);
    const isLast = (Number(state?.stepIndex) || 0) >= steps.length - 1;
    if (matched) actions.append(button(isLast ? "完了" : "確認して次へ", "unipa-update-wizard__button is-primary", () => readState().then((fresh) => next(fresh || state)).catch(() => null)));
    else actions.append(button(`${step.label}へ移動`, "unipa-update-wizard__button is-primary", () => readState().then((fresh) => navigateExpected(fresh || state)).catch(() => null)));
    actions.append(button("中止", "unipa-update-wizard__button", stop));
    root.append(body, actions);
    document.body.append(root);

    clearTimeout(scanTimer);
    clearTimeout(autoAdvanceTimer);
    if (matched) {
      scanTimer = setTimeout(() => scanCurrentPage(state).catch(() => null), SCAN_DELAY_MS);
      // プロファイル手順は科目巡回へ。自動次へは出さない (巡回終了時のみ次へ進む)
      if (step.route === "profile") {
        autoAdvanceTimer = setTimeout(() => finishProfileTick(state), AUTO_ADVANCE_DELAY_MS);
      } else {
        autoAdvanceTimer = setTimeout(() => next(state).catch(() => null), AUTO_ADVANCE_DELAY_MS);
      }
    }
  }

  async function start(options = {}) {
    // 展開抑止がawait前に判定できるよう同期で印を付ける
    markActiveFlag();
    namespace.utils.debugLog?.("wizard", "起動", { source: options.source || "manual", build: namespace.build });
    const token = tabToken();
    const existing = await readState();
    const manual = !options.source || options.source === "manual";
    if (existing?.active && existing.tabToken === token && !manual) {
      render(existing, "自動更新はすでに開始されています。");
      return { ok: true, alreadyActive: true };
    }
    transitionPending = false;
    clearTimeout(autoAdvanceTimer);
    clearTimeout(scanTimer);

    // 資料DL実行中は開始しない (並行遷移による操作無効防止)
    try {
      const dlKey = namespace.constants.storageKeys.materialDownload;
      const dlStored = await namespace.storage.read(dlKey).catch(() => null);
      const dl = dlStored?.[dlKey];
      if (dl?.active && dl.tabToken === token &&
          Date.now() - Date.parse(dl.updatedAt || "") < DL_STATE_TTL_MS) {
        namespace.utils.debugLog?.("wizard", "起動抑止", { reason: "download実行中" });
        return { ok: false, reason: "download-running" };
      }
    } catch (_error) {}

    const { steps } = await resolveSteps();
    if (!steps.length) {
      clearActiveFlag();
      document.getElementById(WIZARD_ID)?.remove();
      const root = el("aside", "unipa-update-wizard is-error");
      root.id = WIZARD_ID;
      root.dataset.unipaExtension = "true";
      root.setAttribute("role", "alert");
      const body = el("div", "unipa-update-wizard__body");
      body.append(el("strong", "", "確認する画面が選択されていません"), el("p", "", "ポップアップの「確認する画面」で1つ以上選んでください。"));
      root.append(body, button("閉じる", "unipa-update-wizard__button", () => root.remove()));
      document.body.append(root);
      await writeState({ active: false, tabToken: token, stepIndex: 0, steps: [], stoppedAt: new Date().toISOString() });
      return { ok: false, reason: "no-steps-selected" };
    }

    // セッション切れでログイン画面にいる場合は、自動ログインが終わるまで待ってから巡回を始める
    const startRoute = namespace.pageContext?.detectPageType?.() || document.documentElement?.dataset?.unipaPage || "";
    if (startRoute === "login") {
      namespace.utils.debugLog?.("wizard", "起動待機 (自動ログイン完了待ち)", { route: startRoute });
      render({ active: true, tabToken: token, stepIndex: 0, steps, completed: {} }, "セッションが切れています。ログインの完了を待っています。");
      const settled = await waitForLoginSettled();
      if (!settled) {
        clearActiveFlag();
        render({ active: false, tabToken: token, stepIndex: 0, steps, completed: {} }, "K-SMAPYIIへのログインがタイムアウトしました。ブラウザでログインし直してください。", true);
        return { ok: false, reason: "login-timeout" };
      }
    }

    const state = {
      active: true,
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
      tabToken: token,
      stepIndex: 0,
      steps,
      completed: {},
      source: options.source || "manual",
      autoAdvance: true,
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    const automatic = state.source === "automatic-login";
    await writeState(state);
    if (automatic) {
      // 自動ログイン直後の開始: セッションは確定済みなのでそのまま巡回する
      const automaticState = await skipFreshSteps(state);
      render(automaticState, `ログインを確認しました。${stepsOf(automaticState).map((step) => step.label).join("・")}を自動で確認します。`);
      const autoRoute = namespace.pageContext?.detectPageType?.() || "unknown";
      if (autoRoute !== currentStep(automaticState)?.route) await navigateExpected(automaticState);
      else if (currentStep(automaticState)?.route === "profile") await finishProfileTick(automaticState);
      return { ok: true, started: true, automatic: true };
    }
    // 手動開始: ここでは移動しない (ログイン画面へ飛ばすと利用者が中断するため)。
    // セッションが失効している場合は、手順の遷移先がログイン画面になった時点で
    // 自動ログイン (または手動ログイン) の完了を待って巡回を再開する。
    if (!automatic && !(await sessionAlive())) {
      // セッション切れ: ページ移動せずに案内だけ出して止める (壊れたページを出さない)
      namespace.utils.debugLog?.("wizard", "セッション失効: 巡回せずに案内", { route: startRoute });
      clearActiveFlag();
      await writeState({ ...state, active: false, stoppedAt: new Date().toISOString(), stopReason: "session-expired" });
      render({ ...state, active: false }, "K-SMAPYIIのセッションが切れています。ブラウザでログインし直してから、もう一度自動更新を実行してください。", true);
      return { ok: false, reason: "session-expired" };
    }
    const advanced = await skipFreshSteps(state);
    const firstLabel = currentStep(advanced)?.label || "";
    render(advanced, `${firstLabel}画面から順番に確認します。`);
    const route = namespace.pageContext?.detectPageType?.() || "unknown";
    if (route !== currentStep(advanced)?.route) await navigateExpected(advanced);
    else if (currentStep(advanced)?.route === "profile") await finishProfileTick(advanced);
    return { ok: true, started: true, automatic: false };
  }

  async function resume() {
    markActiveFlag();
    // 直接遷移フローはwizardとは独立に駆動する (各ページloadで前進)
    await pumpDirectNav().catch(() => null);
    const state = await readState();
    namespace.utils.debugLog?.("wizard", "再開", {
      active: Boolean(state?.active),
      stepIndex: state?.stepIndex,
      step: currentStep(state)?.route,
      route: namespace.pageContext?.detectPageType?.() || "unknown",
      own: state?.tabToken === tabToken(),
      build: namespace.build
    });
    if (!state?.active || state.tabToken !== tabToken()) {
      clearActiveFlag();
      return;
    }
    if (state.autoAdvance !== true) await writeState({ ...state, autoAdvance: true, updatedAt: new Date().toISOString() });
    // エラー画面では自動巡回を止める (連続送信による悪化を防ぐ)。
    // ただし直行POST再発射直後 (pending) はステート失効の可能性があるため中止せず従来経路へ委ねる。
    const bodyText = String(document.body?.innerText || "");
    const currentRoute = namespace.pageContext?.detectPageType?.() || "unknown";
    // セッション切れ (本文の文言) または 公式JSが読めていないページ (リソースが失効で壊れたページ)
    const sessionBroken = /別の画面で操作|セッション.*(切れ|無効|タイムアウト)/.test(bodyText)
      || (currentRoute !== "login" && currentRoute !== "unknown" && !globalThis.PrimeFaces);
    if (sessionBroken) {
      if (state.profileReplay === "pending") {
        await writeState({ ...state, profileReplay: "done", updatedAt: new Date().toISOString() });
        namespace.utils.debugLog?.("course-crawl", "直行POST後エラー画面", { route: "unknown" });
      } else {
        // セッション切れは自動ログイン (または手動ログイン) で回復しうるので、
        // 直ちに中止せず再ログインして再試行する (上限あり)。
        const retries = Number(state.sessionRetries) || 0;
        if (retries < SESSION_RETRY_LIMIT) {
          await writeState({ ...state, sessionRetries: retries + 1, updatedAt: new Date().toISOString() });
          namespace.utils.debugLog?.("wizard", "セッションエラー: 再ログインして再試行", { retries: retries + 1, route: currentRoute });
          render({ ...state, sessionRetries: retries + 1 }, `セッションが切れています。再ログインして自動再試行します (${retries + 1}/${SESSION_RETRY_LIMIT})。`, true);
          setTimeout(relogin, 400);
          return;
        }
        clearActiveFlag();
        await writeState({ ...state, active: false, stoppedAt: new Date().toISOString(), stopReason: "error-page" });
        render({ ...state, active: false }, "セッションが繰り返し切れました。K-SMAPYIIにログインし直してから再度実行してください。", true);
        return;
      }
    }
    const route = namespace.pageContext?.detectPageType?.() || "unknown";
    // ログイン画面では移動を試みない (自動ログインのクリックと競合して再読込がループする)
    if (route === "login") {
      namespace.utils.debugLog?.("wizard", "ログイン画面: 自動ログイン完了を待ち", { route });
      render(state, "セッションが切れています。K-SMAPYIIにログインし直してください。ログイン後は自動で巡回を続けます。");
      return;
    }
    // 正常なページが読めたので再試行枠を戻す (次の失効に備える)
    if (Number(state.sessionRetries) > 0) {
      await writeState({ ...state, sessionRetries: 0, updatedAt: new Date().toISOString() });
    }
    // 直行POST (前ページのホームで確保したquicklink送信) の使用結果判定。
    // pendingのまま残っていれば再発射は決着しなかった (遷移先がprofile外)。使い切りフラグを落とし、
    // 従来経路へ委ねる。route==="profile"での到達は成功。removeSnapshotは既に実施済み。
    if (state?.profileReplay === "pending") {
      await writeState({ ...state, profileReplay: "done", updatedAt: new Date().toISOString() });
      namespace.utils.debugLog?.("course-crawl", "直行POST決着", { route });
    }
    // ホーム滞在中にquicklink送信内容を確保 (将来のprofile直行に使う。wizard動作時のみ)
    if (state?.active && route === "portal") capturePortalProfilePost();
    if (route === currentStep(state)?.route) {
      if (state.navStuck || state.unknownAttempts) {
        await writeState({ ...state, navStuck: 0, unknownAttempts: 0, updatedAt: new Date().toISOString() });
      }
      if (currentStep(state)?.route === "profile") {
        await finishProfileTick(state);
        return;
      }
      render({ ...state, autoAdvance: true }, "自動確認を続けています。");
      return;
    }
    // 同一手順での連続遷移は打ち切る (往復ループ防止)
    const index = Number(state.stepIndex || 0);
    let navStuck = Number(state.navStuck || 0);
    if (state.lastNavIndex === index && Date.now() - Number(state.lastNavAt || 0) < 60000) navStuck += 1;
    else navStuck = 0;
    if (navStuck >= 3) {
      clearActiveFlag();
      await writeState({ ...state, active: false, stoppedAt: new Date().toISOString(), stopReason: "nav-loop" });
      render({ ...state, active: false }, "画面移動を繰り返したため中止しました。手動で移動して「確認して次へ」を押してください。", true);
      return;
    }
    if (route === "unknown") {
      // 内容の遅延読み込み待ち。3回再判定し、変わらなければ移動を試みる
      const attempts = Number(state.unknownAttempts || 0) + 1;
      await writeState({ ...state, lastNavIndex: index, lastNavAt: Date.now(), navStuck, unknownAttempts: attempts, updatedAt: new Date().toISOString() });
      if (attempts <= 3) {
        render(state, "画面を確認しています。");
        setTimeout(() => resume().catch(() => null), 2000);
        return;
      }
    } else {
      await writeState({ ...state, lastNavIndex: index, lastNavAt: Date.now(), navStuck, updatedAt: new Date().toISOString() });
    }
    render({ ...state, autoAdvance: true }, "自動確認を続けています。");
    setTimeout(() => navigateExpected(state).catch(() => null), 100);
  }

  function normalizeCourseName(value) {
    // NFKCで全角数字等を統一後、空白除去・小文字化し、先頭の既読数目印 (×1/0) を剥離する
    return String(value || "").normalize("NFKC").replace(/[\s　]+/g, "").toLowerCase().replace(/^[×✕✖○●〇◎□◇☆★0-9.・:：\-–ー]+/, "");
  }

  // プロファイル手順中の科目巡回。true=遷移・待機のため通常進行を止める。
  // TOP復帰なし。科目表示で取得したら直接次科目リンクを押す。遷移前待機0.5秒。
  // 記録: mapped=対応済み / empty=回答ゼロ。emptyは未対応集合の変化時のみ解除。
  async function profileCrawlTick(state) {
    clearTimeout(autoAdvanceTimer);
    if (currentStep(state)?.route !== "profile") return false;
    // 完了・停止済みは即 return (古いtimerの空転防止)
    if (state.active === false) return false;
    const debug = (message, extra) => namespace.utils.debugLog?.("course-crawl", message, extra);
    const keys = namespace.constants.storageKeys;
    // 巡回移動ではnavStuckの往復検出に当たらないよう鎖を切る
    await writeState({ ...state, navStuck: 0, lastNavIndex: -1, lastNavAt: 0, updatedAt: new Date().toISOString() });
    const stored = await namespace.storage.read([keys.questionnaireEntries, keys.questionnaireCourseMap, keys.profileCourseState, keys.deadlineEntries, keys.timetableEntries]);
    const settings = await namespace.storage.getSettings().catch(() => null);
    // ── 展開完了を最優先で待つ。科目特定 (getCourseContext / findCourseLinks) とアンケート
    // 走査は、全曜日パネルが開き科目リンク数が安定した後に行う (走査途中開始の防止)。
    try {
      if (namespace.pageEnhancer?.expandAccordions) {
        const expansion = await namespace.pageEnhancer.expandAccordions(settings || {}, true);
        debug("全展開待ち", { done: expansion?.done, closed: expansion?.closed, open: expansion?.open, links: expansion?.links });
      }
    } catch (_error) {}
    // ONなら取得済みに関わらず全科目を訪問する (既定ON)
    const forceCheckAll = settings?.profileQuestionnaireCheckAll !== false;
    const entries = namespace.utils.normalizeStoredList(stored[keys.questionnaireEntries]);
    const courseMap = stored[keys.questionnaireCourseMap] || {};
    const unmapped = entries.filter((item) =>
      ["unanswered", "in_progress"].includes(item?.status) && !courseMap[item.id] &&
      !(namespace.scanner.isStudentTargeted ? namespace.scanner.isStudentTargeted(item) : item.studentTargeted));
    const courseState = stored[keys.profileCourseState] || {};
    const courses = { ...(courseState.courses || {}) };
    // 全科目ONは毎回全件再訪する。run単位の訪問済みで判定し、過去の記録は無視する。
    const runId = state.id || "";
    let runVisited = (courseState.lastRunId === runId && Array.isArray(courseState.runVisited))
      ? [...courseState.runVisited]
      : [];
    // mode印はrun毎にリセットする (先頭でボタン→以降科目のみ、を毎回再現)
    let enqMode = courseState.lastRunId === runId ? Boolean(courseState.enqMode) : false;
    const unmappedIds = unmapped.map((item) => item.id).sort();
    const course = namespace.scanner.getCourseContext?.() || "";
    debug("開始", {
      build: namespace.build,
      unmapped: unmappedIds.length,
      titles: unmapped.slice(0, 3).map((item) => String(item?.title || "").slice(0, 40)),
      recorded: Object.keys(courses).length,
      visited: runVisited.length,
      course: course || "(TOP)",
      links: (namespace.scanner.findCourseLinks?.() || []).length,
      forceCheckAll
    });
    const prevUnmapped = Array.isArray(courseState.unmappedIds) ? courseState.unmappedIds : null;
    const saveCourses = (patch) => namespace.storage.write({
      [keys.profileCourseState]: { ...courseState, courses, unmappedIds, lastRunId: runId, runVisited, enqMode, updatedAt: new Date().toISOString(), ...patch }
    });
    if (prevUnmapped && JSON.stringify(prevUnmapped) !== JSON.stringify(unmappedIds)) {
      Object.keys(courses).forEach((key) => {
        if (courses[key]?.status === "empty") delete courses[key];
      });
      debug("空mark解除", { before: prevUnmapped.length, now: unmappedIds.length });
      // 未対応の減少は直前訪問科目の学習成功とみなす
      if (prevUnmapped.length > unmappedIds.length && courseState.lastCourse) {
        courses[normalizeCourseName(courseState.lastCourse)] = { status: "mapped", at: new Date().toISOString() };
        debug("対応確定", { course: courseState.lastCourse });
      }
    }
    const MAPPED_TTL_MS = 30 * 24 * 60 * 60 * 1000;
    const isFreshMapped = (record) => record?.status === "mapped" &&
      (Date.now() - Date.parse(record.at || "") < MAPPED_TTL_MS);
    const pickNextLinks = () => {
      // アンケート未取得時は絞らず全科目を巡回する (対応表の学習前)。
      // 空取得済みとの区別はfetchedAtで行う (全回答済みの空も全走査にしない)。
      const neverFetched = !stored[keys.questionnaireEntries]?.fetchedAt;
      const known = new Set();
      namespace.utils.normalizeStoredList(stored[keys.timetableEntries]).forEach((item) => {
        const name = normalizeCourseName(item?.title);
        if (name) known.add(name);
      });
      namespace.utils.normalizeStoredList(stored[keys.deadlineEntries]).forEach((item) => {
        const name = normalizeCourseName(item?.lessonName);
        if (name) known.add(name);
      });
      const current = normalizeCourseName(namespace.scanner.getCourseContext?.() || "");
      const last = normalizeCourseName(courseState.lastCourse || "");
      const all = namespace.scanner.findCourseLinks?.() || [];
      const links = all
        // 全科目確認ONなら既知集合で絞らない (表記揺れで全滅するため)。未取得・未対応残ありも絞らない (対応科目不明のため)。
        .filter((link) => forceCheckAll || neverFetched || unmappedIds.length > 0 || !known.size || known.has(normalizeCourseName(link.label)))
        // 直前訪問の往復を防ぐため現科目・前科目は除外する
        .filter((link) => normalizeCourseName(link.label) !== current && normalizeCourseName(link.label) !== last)
        .filter((link) => {
          const key = normalizeCourseName(link.label);
          // 全科目確認ON・未取得時は今runの訪問済みのみ除外し、過去の記録は無視して毎回全件見る
          if (forceCheckAll || neverFetched) return !runVisited.includes(key);
          const record = courses[key];
          if (!record) return true;
          if (isFreshMapped(record) || record.status === "empty") return false;
          return (record.attempts || 0) < 2;
        })
        // 未訪問優先・試行少順で全科目を一巡させる
        .sort((a, b) => {
          const ka = normalizeCourseName(a.label);
          const kb = normalizeCourseName(b.label);
          const va = forceCheckAll ? (runVisited.includes(ka) ? 1 : 0) : (courses[ka] ? 1 : 0);
          const vb = forceCheckAll ? (runVisited.includes(kb) ? 1 : 0) : (courses[kb] ? 1 : 0);
          return (va - vb) || ((courses[ka]?.attempts || 0) - (courses[kb]?.attempts || 0));
        });
      // 候補ログは変化時のみ (idle反復の騒音削減)。初出は必ず出す。
      const candidateSig = `${all.length}:${known.size}:${links.length}:${forceCheckAll}`;
      if (candidateSig !== lastCandidateSig) {
        lastCandidateSig = candidateSig;
        debug("候補", { total: all.length, known: known.size, eligible: links.length, forceCheckAll });
      }
      return links;
    };
    // javascript: href付きaのclick()はCSP違反で遮断されるため、
    // 発火中だけhrefを外して既定動作の遷移を抑止する (紐付きハンドラは通常通り実行される)
    const safeClick = namespace.utils.safeClick;
    // 候補を順に試し、押下できた時点で真。不一致は次候補へ (全体中止なし)。
    // ボタンと科目名は遷移開始時に左パネルから確定させる。
    const clickFirstLink = async (links) => {
      const clean = (value) => namespace.scanner.cleanCourseLabel
        ? normalizeCourseName(namespace.scanner.cleanCourseLabel(value))
        : normalizeCourseName(value);
      const anchors = Array.from(document.querySelectorAll("#funcLeftContent a"))
        .filter((node) => !node.closest("[data-unipa-extension='true']"));
      for (const link of (links || []).slice(0, 5)) {
        const want = normalizeCourseName(link.label);
        const anchor = anchors.find((node) => clean(node.textContent) === want)
          || anchors.find((node) => clean(node.textContent).includes(want) || want.includes(clean(node.textContent)));
        if (!anchor) {
          debug("候補skip", { course: link.label });
          continue;
        }
        // detach済みは押下不能のため次候補へ。不可視は一度だけ待って再判定する。
        // 不発clickの「移動」誤記録 (遷移なき停滞) を防ぐ。
        if (!anchor.isConnected) {
          debug("候補skip", { course: link.label, reason: "detached" });
          continue;
        }
        if (anchor.offsetParent === null) {
          await wait(500);
          if (!anchor.isConnected) {
            debug("候補skip", { course: link.label, reason: "detached" });
            continue;
          }
          if (anchor.offsetParent === null) {
            debug("候補skip", { course: link.label, reason: "hidden" });
            continue;
          }
        }
        render(state, `「${link.label}」へ移動します。`);
        safeClick(anchor);
        debug("移動", { course: link.label, from: location.pathname });
        if (!runVisited.includes(want)) runVisited.push(want);
        await saveCourses({ lastCourse: link.label });
        return true;
      }
      debug("中止", { reason: "対象不一致" });
      // 進捗不能のため巡回を終え手順を進める (無限再試行の防止)
      return false;
    };
    // アコーディオン未開で候補リンク不可視のままでは枯渇終了する。
    // 候補基準で不足分ありのみ強制全開し、展開→安定待ち→移動を直列化する。
    async function ensureCandidateLinksVisible() {
      const links = pickNextLinks();
      const visibleOf = (label) => {
        const anchor = findCourseAnchor(normalizeCourseName(label));
        return Boolean(anchor && anchor.isConnected && anchor.offsetParent !== null);
      };
      if (links.length && links.every((link) => visibleOf(link.label))) {
        debug("展開確定", { links: links.length, expanded: false });
        return links;
      }
      try {
        await namespace.pageEnhancer.expandAccordions(settings || {}, true);
      } catch (_error) {}
      let lastOpen = -1;
      let lastLinks = (namespace.scanner.findCourseLinks?.() || []).length;
      for (let i = 0; i < 24; i += 1) {
        await wait(250);
        // 左パネル内で開いた状態のパネル数。0→開放待ちで継続し、複数回安定で抜ける。
        // (旧実装は開済み数を変数closedと呼び、0の即breakで展開待ちが無くなる誤り)
        let openPanels = 0;
        try {
          openPanels = Array.from(document.querySelectorAll("#funcLeftContent .yobiContArea .ui-panel-content, #funcLeftContent .ui-accordion-content"))
            .filter((el) => el.isConnected && getComputedStyle(el).display !== "none").length;
        } catch (_error) {}
        const n = (namespace.scanner.findCourseLinks?.() || []).length;
        if (openPanels > 0 && n === lastLinks && openPanels === lastOpen) break;
        lastLinks = n;
        lastOpen = openPanels;
      }
      for (let i = 0; i < 6; i += 1) {
        await wait(250);
        const n = (namespace.scanner.findCourseLinks?.() || []).length;
        if (n === lastLinks) break;
        lastLinks = n;
      }
      debug("展開確定", { links: lastLinks, openPanels: lastOpen, expanded: true });
      return pickNextLinks();
    }
    // 科目表示内の「アンケート回答」ボタンを探す。左の科目リンク・資料リンクは対象外。
    const findEnqButton = () => Array.from(document.querySelectorAll("#funcHeader button, #funcContent button"))
      .filter((node) => !node.closest("[data-unipa-extension='true']"))
      .find((node) => String(node.textContent || "").includes("アンケート回答")) || null;
    if (course) {
      const courseKey = normalizeCourseName(course);
      const prevRecord = courses[courseKey] || {};
      // 空確定済みは再訪せず終了。ただし未対応残ありは次候補へ進む (対応科目不明のため)。
      // 最終科目後の空ループ防止は候補枯渇で担保する。
      if (prevRecord.status === "empty" && !unmappedIds.length && (!forceCheckAll || runVisited.includes(courseKey))) {
        debug("終了", { reason: "空済み", course });
        return false;
      }
      // 到着直後はAjax完了前に行数0と誤認するため、安定まで待つ (250ms間隔・最大1秒)
      let rows = document.querySelectorAll(".enqHeaderGrid").length;
      let last = -1;
      for (let i = 0; i < 4; i += 1) {
        await wait(250);
        rows = document.querySelectorAll(".enqHeaderGrid").length;
        if (rows === last) break;
        last = rows;
      }
      // 回答の取得順序: 最初に「アンケート回答」を1回だけ開き、以降は科目のみ押下する。
      // 個別の科目ボタン押下は行わない。
      if (!rows && !enqMode) {
        const enqButton = findEnqButton();
        if (enqButton) {
          enqMode = true;
          await saveCourses({ enqMode: true, lastCourse: course });
          debug("アンケート開", { course, mode: true });
          safeClick(enqButton);
          let opened = -1;
          for (let i = 0; i < 4; i += 1) {
            await wait(250);
            rows = document.querySelectorAll(".enqHeaderGrid").length;
            if (rows === opened) break;
            opened = rows;
          }
        }
      }
      // その場で走査し学習させる (dashboardはroute=profileでも走査する)
      try {
        await namespace.deadlineDashboard?.rescan?.();
      } catch (_error) {}
      rows = document.querySelectorAll(".enqHeaderGrid").length;
      // 回答行あり＝モード開 confirmation。保存して以降の押下を抑止する。
      if (rows && !enqMode) {
        enqMode = true;
        await saveCourses({ enqMode: true });
      }
      if (!rows) {
        const prev = courses[courseKey] || {};
        // enqOpenedを保持する (落とすと移行削除が毎回発動し再訪無限ループ)
        courses[courseKey] = { ...prev, status: "empty", attempts: (prev.attempts || 0) + 1, at: new Date().toISOString() };
        await saveCourses({ lastCourse: course });
        debug("空科目", { course });
        render(state, `「${course}」に回答対象なし。次科目へ移動します。`);
      } else {
        const record = courses[courseKey] || {};
        courses[courseKey] = { ...record, attempts: (record.attempts || 0) + 1, at: new Date().toISOString() };
        await saveCourses({ lastCourse: course });
        debug("学習", { course, rows });
        render(state, `「${course}」を取得。次科目へ移動します。`);
      }
      // 取得したらすぐ次科目へ (待機なし)
      const nextLinks = await ensureCandidateLinksVisible();
      if (!nextLinks.length) {
        debug("終了", { reason: "巡回対象なし" });
        return false;
      }
      return clickFirstLink(nextLinks);
    }
    const nextLinks = await ensureCandidateLinksVisible();
    if (!nextLinks.length) {
      debug("終了", { reason: "巡回対象なし", unmapped: unmapped.length });
      await saveCourses({});
      return false;
    }
    // 未対応ゼロかつ全科目記録済みなら新規発見不要。巡回せず手順を進める (全科目確認ON・未取得時を除く)。
    if (!unmapped.length && !forceCheckAll && !neverFetched && courses[normalizeCourseName(nextLinks[0].label)]) {
      debug("終了", { reason: "対応済み", unmapped: 0 });
      await saveCourses({});
      return false;
    }
    return clickFirstLink(nextLinks);
  }

  // 巡回終了時は次手順へ進める (終了のまま放置すると再tickの空転になる)
  // 停滞計数: 移動成功・手順外遷移・進行で0に戻る。再読込で消えないようsession保持。
  const NO_PROGRESS_KEY = "unipa.profile.no-progress";
  const getNoProgress = () => {
    try {
      return Number(sessionStorage.getItem(NO_PROGRESS_KEY) || 0) || 0;
    } catch (_error) {
      return 0;
    }
  };
  const setNoProgress = (count) => {
    try {
      sessionStorage.setItem(NO_PROGRESS_KEY, String(count));
    } catch (_error) {}
  };
  let lastCandidateSig = "";
  // 同タブ内の二重駆動を直列化する。二重clickはJSFのViewState競合
  // (別の画面で操作エラー) を起こすため、先行tickがある間は後続を捨てる。
  let profileTickInFlight = false;
  async function finishProfileTick(state) {
    // 古いtimer由来の陳腐stateで動かさない。最新を読んで非activeなら即 return (完了後の空転防止)。
    let fresh = null;
    try {
      fresh = await readState();
    } catch (error) {
      namespace.utils.debugLog?.("course-crawl", "状態読取失敗", { message: error?.message || String(error) });
      return;
    }
    if (!fresh?.active || fresh.tabToken !== tabToken()) {
      namespace.utils.debugLog?.("course-crawl", "待機", { reason: !fresh?.active ? "inactive" : "別タブ" });
      return;
    }
    if (currentStep(fresh)?.route !== "profile") {
      namespace.utils.debugLog?.("course-crawl", "待機", { reason: "手順外", step: currentStep(fresh)?.route });
      setNoProgress(0);
      return;
    }
    let moved = false;
    if (profileTickInFlight) {
      namespace.utils.debugLog?.("course-crawl", "待機", { reason: "tick実行中" });
      return;
    }
    profileTickInFlight = true;
    try {
      moved = await profileCrawlTick(fresh);
    } catch (error) {
      namespace.utils.debugLog?.("course-crawl", "tick失敗", { message: error?.message || String(error) });
    } finally {
      profileTickInFlight = false;
    }
    if (moved) {
      setNoProgress(0);
      return;
    }
    const before = Number(fresh.stepIndex || 0);
    try {
      await next(fresh);
    } catch (error) {
      namespace.utils.debugLog?.("wizard", "次へ失敗", { message: error?.message || String(error) });
    }
    let after = null;
    try {
      after = await readState();
    } catch (_error) {}
    if (after && Number(after.stepIndex || 0) === before && after.active) {
      const count = getNoProgress() + 1;
      setNoProgress(count);
      namespace.utils.debugLog?.("course-crawl", "進行なし", { count });
      if (count >= 8) {
        clearActiveFlag();
        await writeState({ ...after, active: false, stoppedAt: new Date().toISOString(), stopReason: "profile-stall" }).catch(() => null);
        render({ ...after, active: false }, "クラスプロファイルの確認が進まないため中止しました。手動で移動して「確認して次へ」を押してください。", true);
      }
    } else {
      setNoProgress(0);
    }
  }

  // ダッシュボード→回答の直接遷移はページ跨ぎのため状態駆動で行う。
  // 単一async flowではJSF全画面遷移でcontextが死に、profile放置・二重POSTになる。
  const DIRECT_DEADLINE_MS = 120000;
  const DIRECT_ATTEMPTS = 25;
  const DIRECT_REPUMP_MS = 700;
  let directTimer = null;
  // 実ユーザー操作を拾い、直行state中ならpumpが明け渡す。拡張自身の合成click (.click())
  // はpointer/keyを発火しないため区別できる。
  let directUserTouched = false;
  ["pointerdown", "keydown", "touchstart"].forEach((type) => {
    document.addEventListener(type, () => { directUserTouched = true; }, { capture: true, passive: true });
  });

  // ── クラスプロファイル直行POST (自動更新専用の使い切り経路) ──
  // ホーム画面 (= Bsa00101.xhtml) のquicklink「クラスプロファイル」anchorの実POST構成
  // (action URL + funcFormのhidden全件 + anchor送信param) をsessionStorageに保存し、
  // 他画面からform再構築で同URLへ送る。POSTしたViewStateはJSFの保存窓に依存して自然消去するため、
  // 失敗時は従来どおりホーム経由1ホップへフォールバックする。
  const PROFILE_POST_SESSION_KEY = "unipa.profile.quicklinkPost";
  const PROFILE_POST_TTL_MS = 90000;

  function quicklinkProfileAnchor() {
    return Array.from(document.querySelectorAll("a[aria-label], a[title]"))
      .filter((node) => !node.closest("[data-unipa-extension]"))
      .find((node) => {
        const label = `${node.getAttribute("aria-label") || ""} ${node.getAttribute("title") || ""}`;
        return /クラスプロファイルトップ/.test(label)
          && /addSubmitParam\('funcForm'/.test(String(node.getAttribute("onclick") || ""));
      }) || null;
  }

  function extractAnchorParams(onclick) {
    const text = String(onclick || "");
    const match = text.match(/addSubmitParam\('funcForm',\s*\{([\s\S]*?)\}\)\.submit\('funcForm'\)/);
    if (!match) return [];
    const fields = [];
    const pair = /['"]([^'"]+)['"]\s*:\s*['"]([^'"]+)['"]/g;
    let m;
    while ((m = pair.exec(match[1]))) fields.push([m[1], m[2]]);
    return fields;
  }

  function consumeProfilePostSnapshot() {
    try { sessionStorage.removeItem(PROFILE_POST_SESSION_KEY); } catch (_error) {}
  }

  function capturePortalProfilePost() {
    try {
      const anchor = quicklinkProfileAnchor();
      const form = anchor?.closest("form");
      if (!form) return false;
      const fields = [...extractAnchorParams(anchor.getAttribute("onclick"))];
      const formData = new FormData(form);
      for (const [name, value] of formData.entries()) {
        if (typeof value === "string") fields.push([name, value]);
      }
      sessionStorage.setItem(PROFILE_POST_SESSION_KEY, JSON.stringify({
        action: new URL(form.action, location.href).href,
        fields,
        at: Date.now()
      }));
      namespace.utils.debugLog?.("course-crawl", "直行POST確保", {
        action: String(form.action || "").slice(0, 60),
        fields: fields.length
      });
      return true;
    } catch (error) {
      namespace.utils.debugLog?.("course-crawl", "直行POST確保失敗", { message: error?.message || String(error) });
      return false;
    }
  }

  function replayPortalProfilePost() {
    try {
      const raw = sessionStorage.getItem(PROFILE_POST_SESSION_KEY);
      if (!raw) return false;
      const saved = JSON.parse(raw);
      const fresh = Date.now() - Number(saved?.at || 0) < PROFILE_POST_TTL_MS;
      const valid = Boolean(saved?.action && Array.isArray(saved.fields) && saved.fields.length);
      if (!fresh || !valid) { consumeProfilePostSnapshot(); return false; }
      const form = document.createElement("form");
      form.method = "post";
      form.action = saved.action;
      form.enctype = "application/x-www-form-urlencoded";
      form.style.display = "none";
      for (const [name, value] of saved.fields) {
        const input = document.createElement("input");
        input.type = "hidden";
        input.name = name;
        input.value = value;
        form.append(input);
      }
      (document.body || document.documentElement).append(form);
      consumeProfilePostSnapshot();
      namespace.utils.debugLog?.("course-crawl", "直行POST再発射", { action: saved.action.slice(0, 60), fields: saved.fields.length });
      HTMLFormElement.prototype.submit.call(form);
      return true;
    } catch (error) {
      consumeProfilePostSnapshot();
      namespace.utils.debugLog?.("course-crawl", "直行POST再発射失敗", { message: error?.message || String(error) });
      return false;
    }
  }

  // プロファイルへの直行ナビ。成功={ok:true}。失敗時は従来のホーム経由へフォールバック。
  // patchWriter: stateへの保存口 (main wizard=writeState / 直行遷移=bump)。
  async function gotoProfileSmart(state, patchWriter) {
    const debug = (message, extra) => namespace.utils.debugLog?.("course-crawl", message, extra);
    const route = namespace.pageContext?.detectPageType?.() || "unknown";
    if (route === "portal") {
      const control = namespace.pageContext?.findControlByText?.(["クラスプロファイル", "クラスプロファイルトップ"], document, { preferFuncFormSubmit: true });
      if (control) {
        // 読込直後はPrimeFaces初期化前にクリックが不発になるため旧来の待機を入れる。
        await wait(600);
        namespace.utils.safeClick(control);
        return { ok: true, via: "portal-card" };
      }
      const via = await namespace.pageContext?.activateRoute?.("profile");
      return { ok: Boolean(via?.ok), via: "portal-route" };
    }
    await patchWriter({ profileReplay: "pending" });
    if (replayPortalProfilePost()) {
      debug("直行", { via: "post-replay", from: route });
      return { ok: true, via: "post-replay" };
    }
    // 再発射不可 (確保なし・TTL切れ)。ホーム経由1ホップに落とす。
    await patchWriter({ profileReplay: "unused" });
    const via = await namespace.pageContext?.activateRoute?.("portal");
    debug("直行不可→ホーム経由", { from: route, ok: Boolean(via?.ok) });
    return { ok: Boolean(via?.ok), via: "portal-hop" };
  }

  function clearDirectTimer() {
    try { clearTimeout(directTimer); } catch (_error) {}
    directTimer = null;
  }

  function scheduleDirectPump(ms = DIRECT_REPUMP_MS) {
    clearDirectTimer();
    directTimer = setTimeout(() => pumpDirectNav().catch(() => null), ms);
  }

  async function readDirectState() {
    try {
      const key = namespace.constants.storageKeys.directNav;
      const result = await namespace.storage.read(key);
      return result?.[key] || null;
    } catch (_error) {
      return null;
    }
  }

  async function writeDirectState(state) {
    try {
      const key = namespace.constants.storageKeys.directNav;
      await namespace.storage.write({ [key]: { ...(state || {}), updatedAt: new Date().toISOString() } });
    } catch (_error) {}
  }

  async function clearDirectState() {
    clearDirectTimer();
    try {
      const key = namespace.constants.storageKeys.directNav;
      await namespace.storage.write({ [key]: null });
    } catch (_error) {}
  }

  function findQuestionnaireAnswerLink(normTitle) {
    const rows = Array.from(document.querySelectorAll(".enqHeaderGrid"));
    const hit = rows.find((row) => {
      const name = row.querySelector(".enqName a, .enqName");
      if (!name) return false;
      const rowTitle = String(name.textContent || "").normalize("NFKC").replace(/[\s　]+/g, "").toLowerCase();
      return rowTitle && (rowTitle === normTitle ||
        (rowTitle.length >= 8 && normTitle.length >= 8 && (rowTitle.includes(normTitle) || normTitle.includes(rowTitle))));
    });
    return hit?.querySelector?.(".enqName a") || null;
  }

  function cleanCourseLabelText(value) {
    return namespace.scanner.cleanCourseLabel
      ? normalizeCourseName(namespace.scanner.cleanCourseLabel(value))
      : normalizeCourseName(value);
  }

  function findCourseAnchor(want) {
    const anchors = Array.from(document.querySelectorAll("#funcLeftContent a"))
      .filter((node) => !node.closest("[data-unipa-extension='true']"));
    if (!anchors.length) return null;
    return anchors.find((node) => cleanCourseLabelText(node.textContent) === want)
      || anchors.find((node) => cleanCourseLabelText(node.textContent).includes(want) || want.includes(cleanCourseLabelText(node.textContent)))
      || null;
  }

  // 失敗時は一覧へ戻して状態を消す (放置防止)。best-effort。
  async function failDirectNav(state, at) {
    namespace.utils.debugLog?.("course-crawl", "直行失敗", { at, course: state?.course, rollback: "questionnaires" });
    await clearDirectState();
    try {
      await namespace.pageContext?.activateRoute?.("questionnaires");
    } catch (_error) {}
    return false;
  }

  async function pumpDirectNav() {
    clearDirectTimer();
    const debugPump = (message, extra) => namespace.utils.debugLog?.("course-crawl", message, extra);
    let state = null;
    try {
      state = await readDirectState();
    } catch (_error) {
      return;
    }
    if (!state?.active || state.tabToken !== tabToken()) return;
    if (directUserTouched) {
      // ユーザーが自前で動いた。押し戻さずstateだけ消す。
      await clearDirectState();
      debugPump("直行解除", { reason: "手動操作", course: state.course });
      return;
    }
    if (Date.now() > Number(state.deadline || 0)) {
      await failDirectNav(state, "timeout");
      return;
    }
    // wizard起動中は触らない (二重POST防止)
    try {
      const running = await readState().catch(() => null);
      if (running?.active && running.tabToken === tabToken()) {
        await clearDirectState();
        debugPump("直行抑止", { reason: "wizard実行中" });
        return;
      }
    } catch (_error) {}
    // エラー画面では打ち切る
    try {
      const bodyText = String(document.body?.innerText || "");
      if (/別の画面で操作|セッション.*(切れ|無効|タイムアウト)/.test(bodyText)) {
        await failDirectNav(state, "error-page");
        return;
      }
    } catch (_error) {}
    const route = namespace.pageContext?.detectPageType?.() || "unknown";
    const bump = async (patch) => {
      state = { ...state, ...(patch || {}), updatedAt: new Date().toISOString() };
      await writeDirectState(state);
    };
    const touch = async () => {
      const attempts = Number(state.attempts || 0) + 1;
      if (attempts > DIRECT_ATTEMPTS) {
        await failDirectNav(state, "attempts");
        return false;
      }
      await bump({ attempts });
      return true;
    };
    // 回答画面に到達していたら完了
    try {
      if (namespace.scanner.scanQuestionnaireAnswerPage?.()) {
        debugPump("直行完了", { course: state.course });
        await clearDirectState();
        return;
      }
    } catch (_error) {}
    // 一覧にいる場合は手動開放可能のため終了 (steer不要)。科目ページは対象外。
    if (route === "questionnaires" && state.phase === "to-profile") {
      try {
        if (!namespace.scanner.scanQuestionnaireAnswerPage?.()) {
          debugPump("直行終了", { at: "一覧到達", course: state.course });
          await clearDirectState();
          return;
        }
      } catch (_error) {}
    }
    const onTargetCourse = () => {
      const current = namespace.scanner.getCourseContext?.() || "";
      return current && normalizeCourseName(current) === normalizeCourseName(state.course);
    };
    if (state.phase === "to-profile" && route === "profile") {
      await bump({ phase: "to-course", attempts: 0 });
    }
    if (state.phase === "to-profile") {
      // profileへ1hop。他画面からは直行POST (確保時) → 失敗時ホーム経由へ落とす。
      if (!lockTransition()) { scheduleDirectPump(); return; }
      try {
        const result = await gotoProfileSmart(state, async (patch) => {
          await bump(patch);
        });
        if (!result?.ok) { await failDirectNav(state, result?.via || "portal経由"); return; }
        if (!(await touch())) return;
        scheduleDirectPump(1500);
        return;
      } finally {
        unlockTransitionLater();
      }
    }
    if (state.phase === "to-course") {
      if (onTargetCourse()) {
        await bump({ phase: "to-answer", attempts: 0 });
      } else {
        if (route !== "profile") {
          await bump({ phase: "to-profile", attempts: 0 });
          scheduleDirectPump(100);
          return;
        }
        // 可視リンクが無ければ強制全開 (リンク不在防止)
        try {
          const visible = Array.from(document.querySelectorAll("#funcLeftContent a"))
            .filter((node) => !node.closest("[data-unipa-extension='true']"))
            .some((node) => node.offsetParent !== null);
          if (!visible) {
            const settings = await namespace.storage.getSettings().catch(() => ({}));
            await namespace.pageEnhancer?.expandAccordions?.(settings || {}, true);
          }
        } catch (_error) {}
        if (!lockTransition()) { scheduleDirectPump(); return; }
        try {
          const anchor = findCourseAnchor(normalizeCourseName(state.course));
          if (!anchor) {
            if (!(await touch())) return;
            scheduleDirectPump();
            return;
          }
          namespace.utils.safeClick(anchor);
          if (!(await touch())) return;
          scheduleDirectPump(1500);
          return;
        } finally {
          unlockTransitionLater();
        }
      }
    }
    if (state.phase === "to-answer") {
      if (!onTargetCourse() && route === "profile") {
        await bump({ phase: "to-course", attempts: 0 });
        scheduleDirectPump(100);
        return;
      }
      // 行不在なら回答buttonを開く (巡回enqModeと同型)。1回のみ。
      if (!document.querySelectorAll(".enqHeaderGrid").length && !state.enqClick) {
        const enqButton = Array.from(document.querySelectorAll("#funcHeader button, #funcContent button"))
          .filter((node) => !node.closest("[data-unipa-extension='true']"))
          .find((node) => String(node.textContent || "").includes("アンケート回答")) || null;
        if (enqButton) {
          await bump({ enqClick: true });
          if (!lockTransition()) { scheduleDirectPump(); return; }
          try {
            namespace.utils.safeClick(enqButton);
          } finally {
            unlockTransitionLater();
          }
          debugPump("回答開", { course: state.course });
          if (!(await touch())) return;
          scheduleDirectPump(1500);
          return;
        }
      }
      const link = findQuestionnaireAnswerLink(state.normTitle);
      if (!link) {
        if (!(await touch())) return;
        scheduleDirectPump();
        return;
      }
      if (!lockTransition()) { scheduleDirectPump(); return; }
      try {
        namespace.utils.safeClick(link);
      } finally {
        unlockTransitionLater();
      }
      // 回答画面到着は次loadで検出。遷移しなければrepumpで再試行。
      if (!(await touch())) return;
      scheduleDirectPump(1500);
      return;
    }
  }

  // ダッシュボードからの直接回答遷移。対応表に科目がある場合のみ、
  // 一覧を経由せずプロファイル→科目→回答行へ直行する。無理ならfalse。
  async function openAnswerDirect(item) {
    const debug = (message, extra) => namespace.utils.debugLog?.("course-crawl", message, extra);
    try {
      const running = await readState().catch(() => null);
      if (running?.active && running.tabToken === tabToken()) {
        debug("直行抑止", { reason: "wizard実行中" });
        return false;
      }
      const keys = namespace.constants.storageKeys;
      const stored = await namespace.storage.read([keys.questionnaireEntries, keys.questionnaireCourseMap]).catch(() => null);
      const entries = namespace.utils.normalizeStoredList(stored?.[keys.questionnaireEntries]);
      const courseMap = stored?.[keys.questionnaireCourseMap] || {};
      const entry = entries.find((candidate) => candidate?.id === item?.id) || item;
      // 未回答・回答中・回答済みが直行対象。対応表ありのみ。
      if (!entry || !["unanswered", "in_progress", "answered"].includes(entry.status)) {
        debug("直行抑止", { reason: "対象外", status: entry?.status });
        return false;
      }
      const course = courseMap[entry.id];
      if (!course) {
        debug("直行抑止", { reason: "対応表なし" });
        return false;
      }
      if (!lockTransition()) {
        debug("直行抑止", { reason: "遷移中" });
        return false;
      }
      try {
        const normTitle = String(entry.title || "").normalize("NFKC").replace(/[\s　]+/g, "").toLowerCase();
        const currentCourse = namespace.scanner.getCourseContext?.() || "";
        // 遷移なしで開ける場合は直接開く (context死なし)
        if (currentCourse && normalizeCourseName(currentCourse) === normalizeCourseName(course)) {
          const link = findQuestionnaireAnswerLink(normTitle);
          if (link) {
            debug("直行", { mode: "行直接", course });
            namespace.utils.safeClick(link);
            return true;
          }
        }
        // 以降はページ跨ぎのため状態化する。各ページのresumeがpumpで前進させる。
        // 戻り値true=受理 (呼出側fallback抑止)。成否はpumpが決着させる。
        await writeDirectState({
          active: true,
          id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
          tabToken: tabToken(),
          entryId: entry.id,
          title: entry.title || "",
          normTitle,
          course,
          phase: "to-profile",
          attempts: 0,
          deadline: Date.now() + DIRECT_DEADLINE_MS,
          startedAt: new Date().toISOString()
        });
        unlockTransition();
        directUserTouched = false; // 開始クリック自体は手動操作とみなさない
        await pumpDirectNav().catch(() => null);
        return true;
      } finally {
        unlockTransitionLater();
      }
    } catch (error) {
      namespace.utils.debugLog?.("course-crawl", "直行失敗", { message: error?.message || String(error) });
      return false;
    }
  }

  namespace.updateWizard = { start, stop, resume, openAnswerDirect };

  // 資料一括DL。選択科目を巡回し、行→詳細→添付確認→ファイルDLを順次実行する。
  const DL_ID = "unipa-material-download";
  let dlCancelled = false;
  let dlExpired = false;

  function renderDlPanel(message, done = false, count = 0) {
    document.getElementById(DL_ID)?.remove();
    const root = el("aside", `unipa-update-wizard${done ? " is-complete" : ""}`);
    root.id = DL_ID;
    root.dataset.unipaExtension = "true";
    root.setAttribute("role", "status");
    const body = el("div", "unipa-update-wizard__body");
    body.append(el("strong", "", done ? `資料DL完了（${count}件）` : "資料DL中"), el("p", "", message));
    const actions = el("div", "unipa-update-wizard__actions");
    if (done) {
      actions.append(button("閉じる", "unipa-update-wizard__button", () => root.remove()));
      window.setTimeout(() => { try { root.remove(); } catch (_error) {} }, 3000);
    } else {
      actions.append(button("中止", "unipa-update-wizard__button", () => {
        dlCancelled = true;
        writeDlState({ active: false, tabToken: tabToken(), targets: [], courseIndex: 0, done: [], downloaded: 0, updatedAt: new Date().toISOString() });
      }));
    }
    root.append(body, actions);
    document.body.append(root);
  }

  function cancelDownload() {
    dlCancelled = true;
    writeDlState({ active: false, tabToken: tabToken(), targets: [], courseIndex: 0, done: [], downloaded: 0, updatedAt: new Date().toISOString() });
  }

  // DL実行状態。遷移で文脈が死ぬためstorageに保持し、再読込後に再開する。
  const DL_STATE_TTL_MS = 10 * 60 * 1000;
  const DL_POLL_MS = 100;
  let dlRunning = false;

  async function readDlState() {
    try {
      const key = namespace.constants.storageKeys.materialDownload;
      const result = await namespace.storage.read(key);
      return result?.[key] || null;
    } catch (_error) {
      return null;
    }
  }

  async function writeDlState(value) {
    try {
      const key = namespace.constants.storageKeys.materialDownload;
      await namespace.storage.write({ [key]: value });
    } catch (_error) {}
  }

  async function downloadMaterials(courses, options = {}) {
    const debug = (message, extra) => namespace.utils.debugLog?.("course-crawl", message, extra);
    const list = (courses || []).map((name) => String(name || "").trim()).filter(Boolean);
    const groupFilter = Array.isArray(options.groups) ? options.groups.map((name) => String(name || "")) : null;
    const materialFilter = Array.isArray(options.materials) ? options.materials.map((name) => String(name || "")) : null;
    // 空指定=現在の一覧のみ処理する（一覧内ボタン用）。科目移動は行わない。
    const targets = list.length ? list : [null];
    if (!list.length) {
      const rowsNow = document.querySelectorAll("td.colSizeTitle a").length;
      if (!rowsNow) return { ok: false, reason: "not-material-list" };
    }
    try {
      const running = await readState().catch(() => null);
      if (running?.active && running.tabToken === tabToken()) return { ok: false, reason: "wizard実行中" };
    } catch (_error) {}
    if (dlRunning) return { ok: false, reason: "実行中" };
    await writeDlState({
      active: true,
      tabToken: tabToken(),
      targets,
      courseIndex: 0,
      done: [],
      downloaded: 0,
      groupFilter,
      materialFilter,
      updatedAt: new Date().toISOString()
    });
    debug("DL開始", { targets });
    return runDlLoop();
  }

  async function resumeDownload() {
    if (dlRunning) return;
    const st = await readDlState();
    if (!st?.active || st.tabToken !== tabToken()) return;
    if (Date.now() - Date.parse(st.updatedAt || "") > DL_STATE_TTL_MS) {
      await writeDlState({ ...(st || {}), active: false, updatedAt: new Date().toISOString() });
      return;
    }
    try {
      const running = await readState().catch(() => null);
      if (running?.active && running.tabToken === tabToken()) return;
    } catch (_error) {}
    namespace.utils.debugLog?.("course-crawl", "DL再開", { done: (st.done || []).length });
    return runDlLoop();
  }

  async function runDlLoop() {
    const debug = (message, extra) => namespace.utils.debugLog?.("course-crawl", message, extra);
    if (dlRunning) return { ok: false, reason: "実行中" };
    if (!lockTransition()) return { ok: false, reason: "遷移中" };
    dlRunning = true;
    dlCancelled = false;
    dlExpired = false;
    markActiveFlag();
    const persist = async (patch) => {
      const st = await readDlState();
      if (!st || st.tabToken !== tabToken()) return null;
      const next = { ...st, ...patch, updatedAt: new Date().toISOString() };
      await writeDlState(next);
      return next;
    };
    let downloaded = 0;
    try {
      let st = await readDlState();
      if (!st?.active || st.tabToken !== tabToken()) {
        dlRunning = false;
        unlockTransitionLater();
        return { ok: false, reason: "no-state" };
      }
      const targets = Array.isArray(st.targets) && st.targets.length ? st.targets : [null];
      let courseIndex = Number(st.courseIndex || 0);
      const groupFilter = st.groupFilter || null;
      const materialFilter = st.materialFilter || null;
      downloaded = Number(st.downloaded || 0);
      const safeClick = namespace.utils.safeClick;
      const clean = (value) => namespace.scanner.cleanCourseLabel
        ? normalizeCourseName(namespace.scanner.cleanCourseLabel(value))
        : normalizeCourseName(value);
      const gotoCourse = async (course) => {
        const want = normalizeCourseName(course);
        const current = namespace.scanner.getCourseContext?.() || "";
        if (current && normalizeCourseName(current) === want) return true;
        const route = namespace.pageContext?.detectPageType?.() || "unknown";
        if (route !== "profile") {
          // 他画面からは一度ホームへ戻り、カードボタン (addSubmitParam) でクラスプロファイルへ。
          if (route !== "portal") {
            const via = await namespace.pageContext?.activateRoute?.("portal");
            if (!via?.ok) return false;
            await wait(500);
          }
          const control = namespace.pageContext?.findControlByText?.(["クラスプロファイル", "クラスプロファイルトップ"], document, { preferFuncFormSubmit: true });
          if (control) {
            safeClick(control);
            await wait(500);
          } else {
            const via = await namespace.pageContext?.activateRoute?.("profile");
            if (!via?.ok) return false;
            await wait(500);
          }
        }
        for (let i = 0; i < 32; i += 1) {
          if (dlCancelled) return false;
          const anchors = Array.from(document.querySelectorAll("#funcLeftContent a"))
            .filter((node) => !node.closest("[data-unipa-extension='true']"));
          if (anchors.length) {
            const anchor = anchors.find((node) => clean(node.textContent) === want)
              || anchors.find((node) => clean(node.textContent).includes(want) || want.includes(clean(node.textContent)));
            if (anchor) {
              safeClick(anchor);
              for (let j = 0; j < 32; j += 1) {
                await wait(DL_POLL_MS);
                const now = namespace.scanner.getCourseContext?.() || "";
                if (now && normalizeCourseName(now) === want) return true;
              }
              return false;
            }
          }
          await wait(DL_POLL_MS);
        }
        return false;
      };
      const findTextButton = (label) => Array.from(document.querySelectorAll("button"))
        .filter((node) => !node.closest("[data-unipa-extension='true']"))
        .find((node) => String(node.textContent || "").trim() === label)
        || Array.from(document.querySelectorAll("button"))
          .filter((node) => !node.closest("[data-unipa-extension='true']"))
          .find((node) => String(node.textContent || "").replace(/[\s　]+/g, " ").includes(label)) || null;
      const isShown = (node) => {
        try {
          return getComputedStyle(node).display !== "none";
        } catch (_error) {
          return node.style?.display !== "none";
        }
      };
      for (; courseIndex < targets.length; courseIndex += 1) {
        const course = targets[courseIndex];
        if (dlCancelled) break;
        const bodyNow = String(document.body?.innerText || "");
        if (/別の画面で操作/.test(bodyNow)) {
          debug("DL中止", { reason: "操作無効画面" });
          break;
        }
        if (/自動的にログアウト/.test(bodyNow)) {
          debug("DL中止", { reason: "セッション切れ" });
          renderDlPanel("セッション切れ画面のため中断。この画面を閉じて再ログインしてください。", true, downloaded);
          dlExpired = true;
          dlCancelled = true;
          break;
        }
        if (course) {
          renderDlPanel(`「${course}」へ移動中…`);
          if (!await gotoCourse(course)) {
            debug("DLskip", { course, reason: "科目移動失敗" });
            renderDlPanel(`「${course}」へ移動失敗。次科目へ…`);
            await wait(600);
            await persist({ courseIndex: courseIndex + 1, downloaded });
            continue;
          }
        } else {
          renderDlPanel("この一覧を処理中…");
        }
        let preRows = Array.from(document.querySelectorAll("td.colSizeTitle a")).filter((node) => !node.closest("[data-unipa-extension='true']"));
        if (!preRows.length) {
          const matButton = findTextButton("授業資料");
          if (!matButton) {
            debug("DLskip", { course, reason: "授業資料ボタンなし" });
            renderDlPanel(`「${course}」に授業資料ボタンなし。次科目へ…`);
            await wait(600);
            await persist({ courseIndex: courseIndex + 1, downloaded });
            continue;
          }
          safeClick(matButton);
        }
        let rows = [];
        for (let i = 0; i < 32; i += 1) {
          await wait(DL_POLL_MS);
          rows = Array.from(document.querySelectorAll("td.colSizeTitle a")).filter((node) => !node.closest("[data-unipa-extension='true']"));
          if (rows.length) break;
        }
        debug("DL行", { course, rows: rows.length });
        const rowGroup = (link) => String(link.closest("tr")?.querySelector("td:first-child")?.textContent || "").replace(/[\s　]+/g, " ").trim() || "未分類";
        const rowTitleOf = (link) => String(link.textContent || "").replace(/[\s　]+/g, " ").trim();
        const isWanted = (link) => {
          if (materialFilter) return materialFilter.includes(rowTitleOf(link));
          return !groupFilter || groupFilter.includes(rowGroup(link));
        };
        const doneTitles = new Set((await readDlState())?.done || []);
        const failedTitles = new Map();
        const syncToList = async () => {
          for (let i = 0; i < 32; i += 1) {
            await wait(DL_POLL_MS);
            if (document.querySelectorAll("td.colSizeTitle a").length) return true;
          }
          const back = findTextButton("授業資料");
          if (back) {
            safeClick(back);
            for (let i = 0; i < 32; i += 1) {
              await wait(DL_POLL_MS);
              if (document.querySelectorAll("td.colSizeTitle a").length) return true;
            }
          }
          if (course && await gotoCourse(course)) {
            const matButton = findTextButton("授業資料");
            if (matButton) {
              safeClick(matButton);
              for (let i = 0; i < 32; i += 1) {
                await wait(DL_POLL_MS);
                if (document.querySelectorAll("td.colSizeTitle a").length) return true;
              }
            }
          }
          return false;
        };
        let guard = 0;
        while (guard++ < 60) {
          if (dlCancelled) break;
          const innerBody = String(document.body?.innerText || "");
          if (/別の画面で操作|自動的にログアウト/.test(innerBody)) {
            debug("DL中止", { reason: "エラー画面" });
            dlCancelled = true;
            break;
          }
          const live = Array.from(document.querySelectorAll("td.colSizeTitle a")).filter((node) => !node.closest("[data-unipa-extension='true']"));
          const rowLink = live.find((node) => isWanted(node) && !doneTitles.has(rowTitleOf(node)) && (failedTitles.get(rowTitleOf(node)) || 0) < 2) || null;
          if (!rowLink) {
            if (!live.length) {
              debug("DL再同期", { course });
              if (!await syncToList()) {
                debug("DLskip", { course, reason: "一覧復帰失敗" });
                break;
              }
              continue;
            }
            debug("DL残判定", {
              course,
              live: live.map((node) => rowTitleOf(node).slice(0, 30)),
              done: Array.from(doneTitles).map((title) => String(title).slice(0, 30))
            });
            break;
          }
          const wantTitle = rowTitleOf(rowLink);
          const rowTitle = wantTitle.slice(0, 40);
          renderDlPanel(`「${course || "この一覧"}」 済${doneTitles.size} ${rowTitle}`);
          try {
            safeClick(rowLink);
          } catch (_error) {
            failedTitles.set(wantTitle, (failedTitles.get(wantTitle) || 0) + 1);
            continue;
          }
          let attach = null;
          for (let i = 0; i < 32; i += 1) {
            await wait(DL_POLL_MS);
            attach = findTextButton("添付資料を確認");
            if (attach) break;
          }
          if (!attach) {
            debug("DLskip", { course, rowTitle, reason: "添付なし" });
            doneTitles.add(wantTitle);
            await persist({ done: Array.from(doneTitles), downloaded });
          } else {
            safeClick(attach);
            const findFileDialog = () => {
              const dialogs = Array.from(document.querySelectorAll(".ui-dialog"))
                .filter((dialog) => /ファイル一覧/.test(dialog.textContent || ""));
              return dialogs.find(isShown) || dialogs[0] || null;
            };
            let fileDialog = null;
            for (let i = 0; i < 32; i += 1) {
              await wait(DL_POLL_MS);
              fileDialog = findFileDialog();
              if (fileDialog) break;
            }
            let files = [];
            if (fileDialog) {
              for (let i = 0; i < 32; i += 1) {
                files = Array.from(fileDialog.querySelectorAll(".fileListArea .tableDownloadRow button")).filter((node) =>
                  !node.closest(".dispNone") && !node.classList.contains("dispNone") && node.querySelector(".fa-download"));
                if (files.length) break;
                await wait(DL_POLL_MS);
              }
            }
            for (const file of files) {
              if (dlCancelled) break;
              file.click();
              downloaded += 1;
              await persist({ done: Array.from(doneTitles), downloaded });
              await wait(2000);
            }
            debug("DL取得", { course, rowTitle, files: files.length });
            if (fileDialog) {
              const closer = fileDialog.querySelector(".ui-dialog-titlebar-close");
              if (closer) closer.click();
              for (let i = 0; i < 8; i += 1) {
                await wait(DL_POLL_MS);
                if (!isShown(fileDialog)) break;
              }
              if (isShown(fileDialog)) {
                debug("DL注意", { course, rowTitle, reason: "ダイアログ残留" });
              }
            }
            // 残留オーバーレイは次行の押下を塞ぐため除去する
            Array.from(document.querySelectorAll(".ui-widget-overlay"))
              .filter((overlay) => {
                if (getComputedStyle(overlay).display === "none") return false;
                return !Array.from(document.querySelectorAll(".ui-dialog")).some((dialog) => {
                  try {
                    return getComputedStyle(dialog).display !== "none";
                  } catch (_error) {
                    return false;
                  }
                });
              })
              .forEach((overlay) => overlay.remove());
            doneTitles.add(wantTitle);
            await persist({ done: Array.from(doneTitles), downloaded });
          }
          // 詳細にいるため即時で一覧へ戻す。既に戻っている場合のみ待機を省略する。
          let listed = document.querySelectorAll("td.colSizeTitle a").length > 0;
          if (!listed) {
            const back = findTextButton("授業資料");
            if (back) {
              safeClick(back);
              for (let i = 0; i < 40; i += 1) {
                await wait(DL_POLL_MS);
                if (document.querySelectorAll("td.colSizeTitle a").length) {
                  listed = true;
                  break;
                }
              }
            }
          }
          if (!listed) debug("DL注意", { course, rowTitle, reason: "一覧復帰は次周回の再同期に委任" });
        }
        debug("DL科目完了", { course, done: doneTitles.size });
        await persist({ courseIndex: courseIndex + 1, downloaded, done: [] });
      }
      if (!dlExpired) renderDlPanel(dlCancelled ? "中止しました。" : `完了。${downloaded}件をダウンロードしました。`, true, downloaded);
      debug("DL完了", { downloaded, cancelled: dlCancelled });
      await writeDlState({ active: false, tabToken: tabToken(), targets: [], courseIndex: 0, done: [], downloaded, updatedAt: new Date().toISOString() });
      return { ok: true, downloaded, cancelled: dlCancelled };
    } catch (error) {
      namespace.utils.debugLog?.("course-crawl", "DL失敗", { message: error?.message || String(error) });
      renderDlPanel("失敗しました。", true, downloaded);
      await writeDlState({ active: false, tabToken: tabToken(), targets: [], courseIndex: 0, done: [], downloaded, updatedAt: new Date().toISOString() });
      return { ok: false, reason: "exception" };
    } finally {
      dlRunning = false;
      clearActiveFlag();
      unlockTransitionLater();
    }
  }

  namespace.updateWizard.downloadMaterials = downloadMaterials;
  namespace.updateWizard.resumeDownload = resumeDownload;
  namespace.updateWizard.cancelDownload = cancelDownload;
  globalThis.UnipaExt = namespace;
})();
